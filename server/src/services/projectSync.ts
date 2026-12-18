import path from "path";
import fs from "fs";
import crypto from "crypto";
import { Types } from "mongoose";
import { Project, ProjectFile } from "../models";
import type { IProject } from "../models";
import { ApiError } from "../utils";
import { extractZip, cleanupExtraction, ExtractedFile } from "./zipService";
import { projectFileSource } from "./embedService";

/** How a new version of a codebase differs from the stored one. */
export interface FileDiff {
  added: ExtractedFile[];
  changed: ExtractedFile[];
  removed: string[];
  unchanged: number;
}

/**
 * Compare stored files ({path, hash}) with a new set of files, by content hash.
 */
export function diffFiles(
  current: Array<{ path: string; hash: string }>,
  incoming: ExtractedFile[]
): FileDiff {
  const stored = new Map(current.map((f) => [f.path, f.hash]));
  const seen = new Set<string>();
  const diff: FileDiff = { added: [], changed: [], removed: [], unchanged: 0 };

  for (const f of incoming) {
    seen.add(f.path);
    const hash = stored.get(f.path);
    if (hash === undefined) diff.added.push(f);
    else if (hash !== f.contentHash) diff.changed.push(f);
    else diff.unchanged++;
  }
  diff.removed = current.map((f) => f.path).filter((p) => !seen.has(p));
  return diff;
}

/** Paths are listed up to this many per group in API responses. */
const LISTED_PATHS = 50;

export interface SyncSummary {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  /** Some of the paths, for showing what happened */
  paths: { added: string[]; changed: string[]; removed: string[] };
}

export function summarizeDiff(diff: FileDiff): SyncSummary {
  return {
    added: diff.added.length,
    changed: diff.changed.length,
    removed: diff.removed.length,
    unchanged: diff.unchanged,
    paths: {
      added: diff.added.slice(0, LISTED_PATHS).map((f) => f.path),
      changed: diff.changed.slice(0, LISTED_PATHS).map((f) => f.path),
      removed: diff.removed.slice(0, LISTED_PATHS),
    },
  };
}

// One sync per project at a time (per server process)
const syncing = new Set<string>();

export interface SyncOptions {
  zipPath: string;
  uploadDir: string;
  /** Remove a single folder wrapping the whole archive (GitHub zipballs) */
  stripRootFolder?: boolean;
  /** Fields to update on the project along with the files (e.g. repoRef) */
  set?: Partial<Pick<IProject, "repoRef" | "uploadedZip">>;
}

/**
 * Replace a project's files with the contents of a zip archive (a new
 * upload, or a fresh download from GitHub). Only added, changed and removed
 * files are written. The project's search index is not touched: it shows as
 * outdated until the next embed, which re-embeds just the changed files.
 *
 * `project` should be loaded with its storagePath, so a copy on disk left by
 * older versions can be removed. The zip and the temporary extraction
 * folder are always deleted afterwards.
 */
export async function syncProjectFromZip(project: IProject, opts: SyncOptions): Promise<SyncSummary> {
  const id = String(project._id);
  if (syncing.has(id)) {
    fs.rmSync(opts.zipPath, { force: true });
    throw ApiError.conflict("This project is already being updated. Try again in a moment.");
  }
  syncing.add(id);

  const newDir = path.join(opts.uploadDir, `project-${Date.now()}-${crypto.randomUUID()}`);
  try {
    let files: ExtractedFile[];
    try {
      files = extractZip(opts.zipPath, newDir, { stripRootFolder: opts.stripRootFolder });
    } catch (err: any) {
      throw ApiError.badRequest(err?.message || "Could not read the zip file.");
    }
    if (files.length === 0) {
      throw ApiError.badRequest("No source code files found in the archive.");
    }

    const current = await projectFileSource(project._id as Types.ObjectId).manifest();
    const diff = diffFiles(current, files);
    const changes = diff.added.length + diff.changed.length + diff.removed.length;

    if (changes > 0) {
      // Mark the index outdated first, so a failure halfway still shows it
      await Project.updateOne({ _id: project._id }, { $set: { "metadata.filesChangedAt": new Date() } });

      const writes = [...diff.added, ...diff.changed];
      if (writes.length) {
        await ProjectFile.bulkWrite(
          writes.map((f) => ({
            updateOne: {
              filter: { project: project._id, path: f.path },
              update: { $set: { ...f, project: project._id } },
              upsert: true,
            },
          })),
          { ordered: false }
        );
      }
      if (diff.removed.length) {
        await ProjectFile.deleteMany({ project: project._id, path: { $in: diff.removed } });
      }
    }

    // Older versions kept an extracted copy on disk: it's no longer used
    const oldDir = project.storagePath;
    await Project.updateOne(
      { _id: project._id },
      {
        $set: {
          "metadata.totalFiles": files.length,
          "metadata.totalLines": files.reduce((sum, f) => sum + f.content.split("\n").length, 0),
          ...opts.set,
        },
        $unset: { storagePath: "" },
      }
    );
    if (oldDir && path.resolve(oldDir).startsWith(path.resolve(opts.uploadDir) + path.sep)) {
      cleanupExtraction(oldDir);
    }

    return summarizeDiff(diff);
  } finally {
    cleanupExtraction(newDir);
    fs.rmSync(opts.zipPath, { force: true });
    syncing.delete(id);
  }
}
