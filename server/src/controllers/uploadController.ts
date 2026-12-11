import { Request, Response } from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { Project, ProjectFile } from "../models";
import { ApiError, asyncHandler } from "../utils";
import { extractZip, cleanupExtraction } from "../services";
import { UPLOAD_DIR } from "../middlewares/upload";

const removeFile = (p: string) => {
  if (fs.existsSync(p)) fs.unlinkSync(p);
};

// ─── Upload Codebase (Zip) ───────────────────────────────────
export const uploadCodebase = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      throw ApiError.badRequest("Please upload a .zip file.");
    }
    const zipPath = req.file.path;

    const { name, description, language } = req.body;
    if (!name || !String(name).trim()) {
      removeFile(zipPath);
      throw ApiError.badRequest("Project name is required.");
    }

    const projectDir = path.join(UPLOAD_DIR, `project-${Date.now()}-${crypto.randomUUID()}`);
    let projectId: unknown = null;

    try {
      let extractedFiles;
      try {
        extractedFiles = extractZip(zipPath, projectDir);
      } catch (err: any) {
        throw ApiError.badRequest(err.message || "Could not read the zip file.");
      }

      if (extractedFiles.length === 0) {
        throw ApiError.badRequest("No source code files found in the uploaded archive.");
      }

      const totalLines = extractedFiles.reduce((sum, f) => sum + f.content.split("\n").length, 0);

      // Primary language = most common one, ignoring docs/config files
      const ignore = new Set(["plaintext", "markdown", "json", "yaml"]);
      const langCounts: Record<string, number> = {};
      for (const f of extractedFiles) {
        if (!ignore.has(f.language)) {
          langCounts[f.language] = (langCounts[f.language] || 0) + 1;
        }
      }
      const primaryLang =
        language ||
        Object.entries(langCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ||
        "plaintext";

      const project = await Project.create({
        name: String(name).trim(),
        description: description || "",
        language: primaryLang,
        owner: req.user!._id,
        storagePath: projectDir,
        uploadedZip: req.file.filename,
        status: "active",
        metadata: { totalFiles: extractedFiles.length, totalLines },
      });
      projectId = project._id;

      await ProjectFile.insertMany(
        extractedFiles.map((f) => ({ ...f, project: project._id })),
        { ordered: false }
      );

      removeFile(zipPath); // extracted content is kept for the C++ analyzer

      res.status(201).json({
        success: true,
        message: `Codebase uploaded successfully. ${extractedFiles.length} files extracted.`,
        data: {
          projectId: project._id,
          name: project.name,
          language: primaryLang,
          metadata: project.metadata,
          fileTree: extractedFiles.map((f) => ({
            path: f.path,
            language: f.language,
            sizeBytes: f.sizeBytes,
          })),
        },
      });
    } catch (error) {
      // Roll back everything this request created
      cleanupExtraction(projectDir);
      removeFile(zipPath);
      if (projectId) {
        await Promise.all([
          ProjectFile.deleteMany({ project: projectId }),
          Project.deleteOne({ _id: projectId }),
        ]);
      }
      throw error;
    }
  }
);
