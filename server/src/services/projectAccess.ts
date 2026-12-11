import { Types } from "mongoose";
import { Project, IProject } from "../models";
import { ApiError } from "../utils";

/**
 * Load a project the given user is allowed to use, or throw 404.
 *
 * Every route and socket event that takes a projectId must go through this,
 * so one user can never read or write another user's project, files or chat.
 * A 404 (not 403) is returned for projects owned by someone else so that
 * project IDs can't be probed.
 */
export async function getAccessibleProject(
  projectId: unknown,
  userId: Types.ObjectId | string,
  options: { withStoragePath?: boolean } = {}
): Promise<IProject> {
  if (typeof projectId !== "string" || !Types.ObjectId.isValid(projectId)) {
    throw ApiError.notFound("Project not found.");
  }

  let query = Project.findOne({ _id: projectId, owner: userId });
  if (options.withStoragePath) {
    query = query.select("+storagePath");
  }

  const project = await query;
  if (!project) {
    throw ApiError.notFound("Project not found.");
  }
  return project;
}
