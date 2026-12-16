import { Router } from "express";
import {
  createProject,
  getProjects,
  getProject,
  updateProject,
  deleteProject,
  uploadFiles,
  getFileContent,
  listMembers,
  createInvite,
  revokeInvite,
  updateMember,
  removeMember,
  transferOwnership,
} from "../controllers";
import { authenticate, rateLimit } from "../middlewares";

const router = Router();

// All project routes require authentication
router.use(authenticate);

/**
 * @route   POST /api/projects
 * @desc    Create a new project
 * @access  Private
 */
router.post("/", createProject);

/**
 * @route   GET /api/projects
 * @desc    Get all projects owned by user
 * @access  Private
 */
router.get("/", getProjects);

/**
 * @route   GET /api/projects/:id
 * @desc    Get a single project by ID
 * @access  Private
 */
router.get("/:id", getProject);

/**
 * @route   GET /api/projects/:id/file?path=...
 * @desc    Get one file's content
 * @access  Private
 */
router.get("/:id/file", getFileContent);

/**
 * @route   PUT /api/projects/:id
 * @desc    Update a project
 * @access  Private
 */
router.put("/:id", updateProject);

/**
 * @route   DELETE /api/projects/:id
 * @desc    Delete a project
 * @access  Private
 */
router.delete("/:id", deleteProject);

/**
 * @route   POST /api/projects/:id/files
 * @desc    Upload files to a project
 * @access  Private (editor or owner)
 */
router.post("/:id/files", uploadFiles);

// ─── Sharing ─────────────────────────────────────────────────
const inviteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: "Too many invites. Please wait a few minutes.",
});

/**
 * @route   GET /api/projects/:id/members
 * @desc    Owner, members and (for the owner) pending invites
 * @access  Private (any member)
 */
router.get("/:id/members", listMembers);

/**
 * @route   POST /api/projects/:id/invites  { email, role }
 * @desc    Invite someone by email as editor or viewer
 * @access  Private (owner)
 */
router.post("/:id/invites", inviteLimiter, createInvite);

/**
 * @route   DELETE /api/projects/:id/invites/:inviteId
 * @desc    Revoke a pending invite
 * @access  Private (owner)
 */
router.delete("/:id/invites/:inviteId", revokeInvite);

/**
 * @route   PATCH /api/projects/:id/members/:userId  { role }
 * @desc    Change a member's role
 * @access  Private (owner)
 */
router.patch("/:id/members/:userId", updateMember);

/**
 * @route   DELETE /api/projects/:id/members/:userId
 * @desc    Remove a member (owner), or leave the project (the member themself)
 * @access  Private
 */
router.delete("/:id/members/:userId", removeMember);

/**
 * @route   POST /api/projects/:id/transfer  { userId }
 * @desc    Make a member the owner; the current owner becomes an editor
 * @access  Private (owner)
 */
router.post("/:id/transfer", transferOwnership);

export default router;
