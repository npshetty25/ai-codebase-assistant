import { Request, Response } from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { Types } from "mongoose";
import { ApiError, asyncHandler } from "../utils";
import {
  importZipAsProject,
  importResponse,
  parseGitHubUrl,
  validateRef,
  fetchRepoInfo,
  downloadRepoZip,
  getAccessibleProject,
  syncProjectFromZip,
  SyncSummary,
} from "../services";
import { UPLOAD_DIR } from "../middlewares/upload";

const cleanName = (value: unknown) => (typeof value === "string" ? value.trim() : "");

// ─── Upload Codebase (Zip) ───────────────────────────────────
export const uploadCodebase = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      throw ApiError.badRequest("Please upload a .zip file.");
    }
    const zipPath = req.file.path;

    const name = cleanName(req.body.name);
    if (!name) {
      fs.rmSync(zipPath, { force: true });
      throw ApiError.badRequest("Project name is required.");
    }

    const { project, files } = await importZipAsProject({
      zipPath,
      uploadDir: UPLOAD_DIR,
      ownerId: req.user!._id as Types.ObjectId,
      name,
      description: req.body.description,
      language: req.body.language,
      uploadedZip: req.file.filename,
    });

    res.status(201).json({
      success: true,
      message: `Codebase uploaded successfully. ${files.length} files extracted.`,
      data: importResponse(project, files),
    });
  }
);

/** "3 added, 1 changed, 2 removed" or "no files changed" */
function describeSync(s: SyncSummary): string {
  const parts = [
    s.added && `${s.added} added`,
    s.changed && `${s.changed} changed`,
    s.removed && `${s.removed} removed`,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "no files changed";
}

// ─── Upload a new version of a project (Zip) ─────────────────
// Replaces the project's files with the archive's: only added, changed and
// removed files are written, so the next embed re-indexes just those.
export const uploadNewVersion = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      throw ApiError.badRequest("Please upload a .zip file.");
    }
    const zipPath = req.file.path;

    let project;
    try {
      project = await getAccessibleProject(req.params.projectId, req.user!._id, {
        minRole: "editor",
        withStoragePath: true,
      });
    } catch (error) {
      fs.rmSync(zipPath, { force: true });
      throw error;
    }

    const summary = await syncProjectFromZip(project, {
      zipPath,
      uploadDir: UPLOAD_DIR,
      set: { uploadedZip: req.file.filename },
    });

    res.status(200).json({
      success: true,
      message: `New version uploaded: ${describeSync(summary)}.`,
      data: summary,
    });
  }
);

// ─── Import a public GitHub repository ───────────────────────
// Body: { repoUrl, branch?, name?, description? }
// Downloads the repo's zip archive (max 50 MB) and imports it exactly like
// an uploaded zip, with the same safety checks and limits.
export const importFromGitHub = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const parsed = parseGitHubUrl(req.body.repoUrl);
    const branch = cleanName(req.body.branch);
    const requestedRef = branch ? validateRef(branch) : parsed.ref;

    const info = await fetchRepoInfo(parsed.owner, parsed.repo);
    const ref = requestedRef || info.defaultBranch;

    const zipName = `github-${Date.now()}-${crypto.randomUUID()}.zip`;
    const zipPath = path.join(UPLOAD_DIR, zipName);
    try {
      await downloadRepoZip(info.owner, info.repo, ref, zipPath);
    } catch (error) {
      fs.rmSync(zipPath, { force: true });
      throw error;
    }

    const name = (cleanName(req.body.name) || info.repo).slice(0, 100);
    const description = (cleanName(req.body.description) || info.description).slice(0, 500);

    const { project, files } = await importZipAsProject({
      zipPath,
      uploadDir: UPLOAD_DIR,
      ownerId: req.user!._id as Types.ObjectId,
      name,
      description,
      repoUrl: info.htmlUrl,
      repoRef: ref,
      stripRootFolder: true,
    });

    res.status(201).json({
      success: true,
      message: `Imported ${info.fullName}@${ref}. ${files.length} files extracted.`,
      data: importResponse(project, files),
    });
  }
);

// ─── Sync an imported project from GitHub ────────────────────
// Body: { branch? } (defaults to the branch or tag it was imported from)
// Downloads the repo again and updates only the files that changed.
export const syncFromGitHub = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id, {
      minRole: "editor",
      withStoragePath: true,
    });
    if (!project.repoUrl?.startsWith("https://github.com/")) {
      throw ApiError.badRequest("This project wasn't imported from GitHub.");
    }

    const parsed = parseGitHubUrl(project.repoUrl);
    const branch = cleanName(req.body?.branch);
    const requestedRef = branch ? validateRef(branch) : project.repoRef;
    const info = await fetchRepoInfo(parsed.owner, parsed.repo);
    const ref = requestedRef || info.defaultBranch;

    const zipPath = path.join(UPLOAD_DIR, `github-${Date.now()}-${crypto.randomUUID()}.zip`);
    try {
      await downloadRepoZip(info.owner, info.repo, ref, zipPath);
    } catch (error) {
      fs.rmSync(zipPath, { force: true });
      throw error;
    }

    const summary = await syncProjectFromZip(project, {
      zipPath,
      uploadDir: UPLOAD_DIR,
      stripRootFolder: true,
      set: { repoRef: ref },
    });

    res.status(200).json({
      success: true,
      message: `Synced ${info.fullName}@${ref}: ${describeSync(summary)}.`,
      data: { ...summary, repoRef: ref },
    });
  }
);
