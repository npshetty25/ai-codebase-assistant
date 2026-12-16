import { Request, Response } from "express";
import { Types } from "mongoose";
import { Project, ProjectInvite, User, MemberRole, activeInviteFilter, inviteExpiry } from "../models";
import { ApiError, asyncHandler } from "../utils";
import { getProjectAccess } from "../services";
import { evictFromProject } from "../sockets/chatHandler";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_PENDING_INVITES = 50;

/** Validate a member role from a request body. */
export function parseMemberRole(value: unknown): MemberRole {
  if (value === "editor" || value === "viewer") return value;
  throw ApiError.badRequest('Role must be "editor" or "viewer".');
}

/** Validate and normalize an email address from a request body. */
export function parseInviteEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    throw ApiError.badRequest("Please enter a valid email address.");
  }
  return email;
}

function parseObjectId(value: unknown, what: string): string {
  if (typeof value !== "string" || !Types.ObjectId.isValid(value)) {
    throw ApiError.notFound(`${what} not found.`);
  }
  return value;
}

const userSummary = (u: { _id: unknown; name: string; email: string }) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
});

const inviteSummary = (i: { _id: unknown; email: string; role: MemberRole; createdAt: Date; expiresAt?: Date }) => ({
  id: String(i._id),
  email: i.email,
  role: i.role,
  createdAt: i.createdAt,
  expiresAt: i.expiresAt ?? inviteExpiry(new Date(i.createdAt).getTime()),
});

// ─── List members ────────────────────────────────────────────
// GET /api/projects/:id/members
// Everyone with access sees the team; only the owner sees pending invites.
export const listMembers = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { project, role } = await getProjectAccess(req.params.id, req.user!._id);

    const ids = [project.owner, ...project.members.map((m) => m.user)];
    const users = await User.find({ _id: { $in: ids } }).select("name email").lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));

    const owner = byId.get(String(project.owner));
    const members = project.members
      .filter((m) => byId.has(String(m.user)))
      .map((m) => ({ ...userSummary(byId.get(String(m.user))!), role: m.role, addedAt: m.addedAt }));

    const invites =
      role === "owner"
        ? (
            await ProjectInvite.find({ project: project._id, ...activeInviteFilter() })
              .sort({ createdAt: 1 })
              .lean()
          ).map(inviteSummary)
        : [];

    res.status(200).json({
      success: true,
      data: {
        role,
        owner: owner ? userSummary(owner) : null,
        members,
        invites,
      },
    });
  }
);

// ─── Invite by email ─────────────────────────────────────────
// POST /api/projects/:id/invites  { email, role }
// Inviting an address that already has a pending invite updates its role
// and renews it (also when it had expired).
export const createInvite = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { project } = await getProjectAccess(req.params.id, req.user!._id, { minRole: "owner" });
    const email = parseInviteEmail(req.body.email);
    const role = parseMemberRole(req.body.role ?? "viewer");

    if (email === req.user!.email.toLowerCase()) {
      throw ApiError.badRequest("You already own this project.");
    }
    const existingUser = await User.findOne({ email }).select("_id").lean();
    if (existingUser && project.members.some((m) => String(m.user) === String(existingUser._id))) {
      throw ApiError.conflict("That person is already a member. Change their role instead.");
    }

    const pending = await ProjectInvite.countDocuments({ project: project._id, ...activeInviteFilter() });
    if (pending >= MAX_PENDING_INVITES) {
      throw ApiError.badRequest(`A project can have at most ${MAX_PENDING_INVITES} pending invites.`);
    }

    let invite;
    try {
      invite = await ProjectInvite.findOneAndUpdate(
        { project: project._id, email, status: "pending" },
        { $set: { role, invitedBy: req.user!._id, expiresAt: inviteExpiry() } },
        { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
      );
    } catch (error: any) {
      // Two invites for the same address at the same moment
      if (error?.code === 11000) throw ApiError.conflict("That address was just invited.");
      throw error;
    }

    res.status(201).json({
      success: true,
      message: `Invite sent to ${email}. They'll see it when they sign in with that address.`,
      data: {
        invite: inviteSummary(invite!),
      },
    });
  }
);

// ─── Revoke an invite ────────────────────────────────────────
// DELETE /api/projects/:id/invites/:inviteId
export const revokeInvite = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { project } = await getProjectAccess(req.params.id, req.user!._id, { minRole: "owner" });
    const inviteId = parseObjectId(req.params.inviteId, "Invite");

    const result = await ProjectInvite.updateOne(
      { _id: inviteId, project: project._id, status: "pending" },
      { $set: { status: "revoked", respondedAt: new Date() } }
    );
    if (result.matchedCount === 0) throw ApiError.notFound("Invite not found.");

    res.status(200).json({ success: true, message: "Invite revoked." });
  }
);

// ─── Change a member's role ──────────────────────────────────
// PATCH /api/projects/:id/members/:userId  { role }
export const updateMember = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { project } = await getProjectAccess(req.params.id, req.user!._id, { minRole: "owner" });
    const userId = parseObjectId(req.params.userId, "Member");
    const role = parseMemberRole(req.body.role);

    const member = project.members.find((m) => String(m.user) === userId);
    if (!member) throw ApiError.notFound("Member not found.");
    member.role = role;
    await project.save();

    res.status(200).json({ success: true, message: "Role updated.", data: { userId, role } });
  }
);

// ─── Remove a member, or leave ───────────────────────────────
// DELETE /api/projects/:id/members/:userId
// The owner can remove anyone; members can remove themselves (leave).
export const removeMember = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { project, role } = await getProjectAccess(req.params.id, req.user!._id);
    const userId = parseObjectId(req.params.userId, "Member");
    const self = String(req.user!._id) === userId;

    if (String(project.owner) === userId) {
      throw ApiError.badRequest("The owner can't leave their own project. Delete it instead.");
    }
    if (role !== "owner" && !self) {
      throw ApiError.forbidden("Only the project owner can do this.");
    }

    const result = await Project.updateOne(
      { _id: project._id },
      { $pull: { members: { user: new Types.ObjectId(userId) } } }
    );
    if (result.modifiedCount === 0) throw ApiError.notFound("Member not found.");

    await evictFromProject(
      String(project._id),
      self ? "You left this project." : "You were removed from this project.",
      userId
    );

    res.status(200).json({ success: true, message: self ? "You left the project." : "Member removed." });
  }
);

// ─── My pending invites ──────────────────────────────────────
// GET /api/invites
export const listMyInvites = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const invites = await ProjectInvite.find({ email: req.user!.email.toLowerCase(), ...activeInviteFilter() })
      .sort({ createdAt: -1 })
      .populate<{ project: { _id: Types.ObjectId; name: string; description: string } | null }>(
        "project",
        "name description"
      )
      .populate<{ invitedBy: { name: string } | null }>("invitedBy", "name")
      .lean();

    res.status(200).json({
      success: true,
      data: {
        invites: invites
          .filter((i) => i.project) // project deleted since
          .map((i) => ({
            id: String(i._id),
            role: i.role,
            createdAt: i.createdAt,
            expiresAt: i.expiresAt ?? inviteExpiry(new Date(i.createdAt).getTime()),
            project: { id: String(i.project!._id), name: i.project!.name, description: i.project!.description },
            invitedBy: i.invitedBy?.name ?? "Someone",
          })),
      },
    });
  }
);

/** Load a pending, unexpired invite addressed to the signed-in user, or 404. */
async function findMyInvite(req: Request) {
  const inviteId = parseObjectId(req.params.inviteId, "Invite");
  const invite = await ProjectInvite.findOne({
    _id: inviteId,
    email: req.user!.email.toLowerCase(),
    ...activeInviteFilter(),
  });
  if (!invite) {
    throw ApiError.notFound("Invite not found. It may have been revoked or expired; ask for a new one.");
  }
  return invite;
}

// ─── Accept an invite ────────────────────────────────────────
// POST /api/invites/:inviteId/accept
export const acceptInvite = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const invite = await findMyInvite(req);
    const userId = req.user!._id;

    const project = await Project.findById(invite.project).select("owner members");
    if (!project) {
      invite.status = "revoked";
      invite.respondedAt = new Date();
      await invite.save();
      throw ApiError.notFound("That project no longer exists.");
    }

    if (String(project.owner) !== String(userId)) {
      const existing = project.members.find((m) => String(m.user) === String(userId));
      if (existing) {
        existing.role = invite.role;
        await project.save();
      } else {
        // Atomic, so accepting twice at once can't add the user twice
        await Project.updateOne(
          { _id: project._id, "members.user": { $ne: userId } },
          { $push: { members: { user: userId, role: invite.role, addedAt: new Date() } } }
        );
      }
    }

    invite.status = "accepted";
    invite.respondedAt = new Date();
    await invite.save();

    res.status(200).json({
      success: true,
      message: "You joined the project.",
      data: { projectId: String(project._id), role: invite.role },
    });
  }
);

// ─── Decline an invite ───────────────────────────────────────
// POST /api/invites/:inviteId/decline
export const declineInvite = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const invite = await findMyInvite(req);
    invite.status = "declined";
    invite.respondedAt = new Date();
    await invite.save();
    res.status(200).json({ success: true, message: "Invite declined." });
  }
);

// ─── Transfer ownership ──────────────────────────────────────
// POST /api/projects/:id/transfer  { userId }
// The new owner must already be a member. The old owner stays as an editor.
export const transferOwnership = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { project } = await getProjectAccess(req.params.id, req.user!._id, { minRole: "owner" });
    const userId = parseObjectId(req.body?.userId, "Member");
    const me = req.user!._id as Types.ObjectId;
    if (String(me) === userId) throw ApiError.badRequest("You already own this project.");

    const target = new Types.ObjectId(userId);
    // Only succeeds if we are still the owner and the target is still a member
    const result = await Project.updateOne(
      { _id: project._id, owner: me, "members.user": target },
      { $set: { owner: target }, $pull: { members: { user: target } } }
    );
    if (result.modifiedCount === 0) throw ApiError.notFound("Member not found.");

    await Project.updateOne(
      { _id: project._id, "members.user": { $ne: me } },
      { $push: { members: { user: me, role: "editor", addedAt: new Date() } } }
    );

    const newOwner = await User.findById(target).select("name").lean();
    res.status(200).json({
      success: true,
      message: `${newOwner?.name ?? "They"} now owns this project. You're an editor.`,
      data: { owner: userId, role: "editor" },
    });
  }
);
