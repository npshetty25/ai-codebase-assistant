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
