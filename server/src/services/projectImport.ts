import path from "path";
import fs from "fs";
import crypto from "crypto";
import { Types } from "mongoose";
import { Project, ProjectFile } from "../models";
import { ApiError } from "../utils";
import { extractZip, cleanupExtraction, ExtractedFile } from "./zipService";

// Files that don't count when picking the project's main language
const NOT_A_LANGUAGE = new Set(["plaintext", "markdown", "json", "yaml"]);

/** The most common language among the files, ignoring docs and config. */
export function primaryLanguage(files: Pick<ExtractedFile, "language">[]): string {
  const counts: Record<string, number> = {};
  for (const f of files) {
    if (!NOT_A_LANGUAGE.has(f.language)) counts[f.language] = (counts[f.language] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "plaintext";
}

export interface ZipImportOptions {
  zipPath: string;
  uploadDir: string;
  ownerId: Types.ObjectId;
  name: string;
  description?: string;
  language?: string;
  /** Name of the stored archive, kept for reference */
  uploadedZip?: string;
  repoUrl?: string;
  repoRef?: string;
  /** Remove a single folder wrapping the whole archive (GitHub zipballs) */
  stripRootFolder?: boolean;
}

/**
 * Extract a zip archive (uploaded or downloaded) into a new project.
 * Applies zipService's safety checks and limits. On any failure everything
 * created so far is removed. The zip itself is always deleted afterwards.
 */
export async function importZipAsProject(opts: ZipImportOptions) {
  const projectDir = path.join(opts.uploadDir, `project-${Date.now()}-${crypto.randomUUID()}`);
  let projectId: Types.ObjectId | null = null;

  try {
    let files: ExtractedFile[];
    try {
      files = extractZip(opts.zipPath, projectDir, { stripRootFolder: opts.stripRootFolder });
    } catch (err: any) {
      throw ApiError.badRequest(err?.message || "Could not read the zip file.");
    }
    if (files.length === 0) {
      throw ApiError.badRequest("No source code files found in the archive.");
    }

    const totalLines = files.reduce((sum, f) => sum + f.content.split("\n").length, 0);
    const language = opts.language || primaryLanguage(files);

    const project = await Project.create({
      name: opts.name,
      description: opts.description || "",
      language,
      owner: opts.ownerId,
      storagePath: projectDir,
      uploadedZip: opts.uploadedZip,
      repoUrl: opts.repoUrl,
      repoRef: opts.repoRef,
      status: "active",
      metadata: { totalFiles: files.length, totalLines },
    });
    projectId = project._id as Types.ObjectId;

    await ProjectFile.insertMany(
      files.map((f) => ({ ...f, project: project._id })),
      { ordered: false }
    );

    return { project, files };
  } catch (error) {
    cleanupExtraction(projectDir);
    if (projectId) {
      await Promise.all([
        ProjectFile.deleteMany({ project: projectId }),
        Project.deleteOne({ _id: projectId }),
      ]);
    }
    throw error;
  } finally {
    // Extracted files are kept on disk for the C++ analyzer; the zip isn't needed
    fs.rmSync(opts.zipPath, { force: true });
  }
}

/** The response body both import endpoints return. */
export function importResponse(project: { _id: unknown; name: string; language: string; metadata: unknown; repoUrl?: string; repoRef?: string }, files: ExtractedFile[]) {
  return {
    projectId: project._id,
    name: project.name,
    language: project.language,
    metadata: project.metadata,
    repoUrl: project.repoUrl,
    repoRef: project.repoRef,
    fileTree: files.map((f) => ({ path: f.path, language: f.language, sizeBytes: f.sizeBytes })),
  };
}
