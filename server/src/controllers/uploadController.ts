import { Request, Response } from "express";
import path from "path";
import fs from "fs";
import { Project } from "../models";
import { ApiError, asyncHandler } from "../utils";
import { extractZip, cleanupExtraction } from "../services";
import { UPLOAD_DIR } from "../middlewares/upload";

// ─── Upload Codebase (Zip) ───────────────────────────────────
export const uploadCodebase = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.file) {
      throw ApiError.badRequest("Please upload a .zip file.");
    }

    const { name, description, language } = req.body;

    if (!name) {
      // Clean up uploaded file if validation fails
      fs.unlinkSync(req.file.path);
      throw ApiError.badRequest("Project name is required.");
    }

    // Create a project-specific extraction directory
    const projectDir = path.join(
      UPLOAD_DIR,
      `project-${Date.now()}-${Math.round(Math.random() * 1e6)}`
    );

    try {
      // Extract zip and get file metadata
      const extractedFiles = extractZip(req.file.path, projectDir);

      if (extractedFiles.length === 0) {
        cleanupExtraction(projectDir);
        fs.unlinkSync(req.file.path);
        throw ApiError.badRequest(
          "No source code files found in the uploaded archive."
        );
      }

      // Calculate metadata
      const totalLines = extractedFiles.reduce(
        (sum, f) => sum + f.content.split("\n").length,
        0
      );

      // Detect primary language from file distribution
      const langCounts: Record<string, number> = {};
      for (const f of extractedFiles) {
        langCounts[f.language] = (langCounts[f.language] || 0) + 1;
      }
      const primaryLang =
        language ||
        Object.entries(langCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ||
        "javascript";

      // Create project in MongoDB
      const project = await Project.create({
        name,
        description: description || "",
        language: primaryLang,
        owner: req.user!._id,
        files: extractedFiles,
        storagePath: projectDir,
        uploadedZip: req.file.filename,
        status: "active",
        metadata: {
          totalFiles: extractedFiles.length,
          totalLines,
        },
      } as any);

      // Clean up the zip file (extracted content is kept)
      fs.unlinkSync(req.file.path);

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
      // Clean up on failure
      cleanupExtraction(projectDir);
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      throw error;
    }
  }
);
