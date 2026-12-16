import { Types } from "mongoose";
import { ProjectFile } from "../models";
import { ApiError, contentHash } from "../utils";
import { aiService, AIFile, EmbedResponse, ManifestEntry } from "./aiService";

/**
 * Where the files to embed come from (the ProjectFile collection; tests use a fake).
 */
export interface EmbedSource {
  /** Path and content hash of every file the project has now. */
  manifest(): Promise<ManifestEntry[]>;
  /** Files with content: the given paths, or all of them. */
  load(paths?: string[]): Promise<AIFile[]>;
}

/**
 * Bring a project's vector index up to date.
 *
 * Asks the AI service which files changed since the last embed (by content
 * hash) and sends only those, plus the paths of deleted files. Falls back to
 * a full rebuild when there is no usable index yet, when the index has to be
 * rebuilt (older format, other embedding settings), or when `full` is set.
 */
export async function syncProjectIndex(
  projectId: string,
  source: EmbedSource,
  opts: { full?: boolean } = {}
): Promise<EmbedResponse> {
  const manifest = await source.manifest();
  if (manifest.length === 0) {
    throw ApiError.badRequest("Project has no files.");
  }

  if (!opts.full) {
    const plan = await aiService.embedPlan({ projectId, files: manifest });
    if (!plan.full) {
      const changed = [...plan.added, ...plan.changed];
      try {
        return await aiService.embedUpdate({
          projectId,
          files: changed.length ? await source.load(changed) : [],
          deleted: plan.deleted,
        });
      } catch (error: any) {
        // The index was deleted, or must be rebuilt, since the plan was made
        const status = error?.response?.status;
        if (status !== 404 && status !== 409) throw error;
      }
    }
  }

  return aiService.embed({ projectId, files: await source.load() });
}

/**
 * Read files to embed from MongoDB. Files stored before content hashes
 * existed get theirs computed and saved on the first call.
 */
export function projectFileSource(projectId: Types.ObjectId): EmbedSource {
  return {
    async manifest() {
      const files = await ProjectFile.find({ project: projectId })
        .select("path contentHash")
        .lean();

      const missing = files.filter((f) => !f.contentHash).map((f) => f._id);
      if (missing.length) {
        const old = await ProjectFile.find({ _id: { $in: missing } })
          .select("content")
          .lean();
        const hashes = new Map(old.map((f) => [String(f._id), contentHash(f.content ?? "")]));
        await ProjectFile.bulkWrite(
          old.map((f) => ({
            updateOne: {
              filter: { _id: f._id },
              update: { $set: { contentHash: hashes.get(String(f._id)) } },
            },
          }))
        );
        for (const f of files) f.contentHash ??= hashes.get(String(f._id));
      }

      return files.map((f) => ({ path: f.path, hash: f.contentHash! }));
    },

    async load(paths) {
      const filter = paths
        ? { project: projectId, path: { $in: paths } }
        : { project: projectId };
      const files = await ProjectFile.find(filter)
        .select("path content language contentHash -_id")
        .lean();
      return files.map((f) => ({
        path: f.path,
        content: f.content,
        language: f.language,
        hash: f.contentHash || contentHash(f.content ?? ""),
      }));
    },
  };
}
