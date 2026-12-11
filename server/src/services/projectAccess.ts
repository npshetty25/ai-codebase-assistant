import { Types } from "mongoose";
import { Project, IProject } from "../models";
import { ApiError } from "../utils";

/**
 * What a user may do in a project:
 * - viewer: read files, search, ask AI, run the quality check, chat
 * - editor: also edit details, add files, analyze and (re)index
 * - owner:  also delete the project and manage members and invites
 */
export type ProjectRole = "owner" | "editor" | "viewer";

const RANK: Record<ProjectRole, number> = { viewer: 1, editor: 2, owner: 3 };

const DENIED: Record<ProjectRole, string> = {
  viewer: "You don't have access to this project.",
  editor: "Only editors and the project owner can do this.",
  owner: "Only the project owner can do this.",
};

/** The user's role in the project, or null if they have no access. */
export function roleOf(
  project: Pick<IProject, "owner" | "members">,
  userId: Types.ObjectId | string
): ProjectRole | null {
  const id = String(userId);
  if (String(project.owner) === id) return "owner";
  const member = project.members?.find((m) => String(m.user) === id);
  return member ? member.role : null;
}

/** True if `role` is at least `min`. */
export function hasRole(role: ProjectRole | null, min: ProjectRole): boolean {
  return role !== null && RANK[role] >= RANK[min];
}

/** Mongo filter for projects the user owns or is a member of. */
export function accessibleProjectsFilter(userId: Types.ObjectId | string) {
  return { $or: [{ owner: userId }, { "members.user": userId }] };
}

/**
 * Load a project the user can use with at least `minRole`, plus their role.
 *
 * Every route and socket event that takes a projectId must go through this.
 * Projects the user has no access to give 404 (not 403), so project IDs
 * can't be probed. Members without the required role get 403.
 */
export async function getProjectAccess(
  projectId: unknown,
  userId: Types.ObjectId | string,
  options: { withStoragePath?: boolean; minRole?: ProjectRole } = {}
): Promise<{ project: IProject; role: ProjectRole }> {
  if (typeof projectId !== "string" || !Types.ObjectId.isValid(projectId)) {
    throw ApiError.notFound("Project not found.");
  }

  let query = Project.findOne({ _id: projectId, ...accessibleProjectsFilter(userId) });
  if (options.withStoragePath) {
    query = query.select("+storagePath");
  }

  const project = await query;
  const role = project ? roleOf(project, userId) : null;
  if (!project || !role) {
    throw ApiError.notFound("Project not found.");
  }

  const minRole = options.minRole ?? "viewer";
  if (!hasRole(role, minRole)) {
    throw ApiError.forbidden(DENIED[minRole]);
  }
  return { project, role };
}

/** Same as getProjectAccess, returning only the project. */
export async function getAccessibleProject(
  projectId: unknown,
  userId: Types.ObjectId | string,
  options: { withStoragePath?: boolean; minRole?: ProjectRole } = {}
): Promise<IProject> {
  return (await getProjectAccess(projectId, userId, options)).project;
}
