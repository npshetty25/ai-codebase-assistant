import { Request, Response } from "express";
import { Project } from "../models";
import { ApiError, asyncHandler } from "../utils";
import { aiService } from "../services";

// ─── Ask AI (Analyze) ────────────────────────────────────────
export const askAnalyze = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { projectId } = req.params;

    const project = await Project.findOne({
      _id: projectId,
      owner: req.user!._id,
    });

    if (!project) {
      throw ApiError.notFound("Project not found.");
    }

    if (!project.files || project.files.length === 0) {
      throw ApiError.badRequest("Project has no files to analyze.");
    }

    // Check AI service health first
    const healthy = await aiService.isHealthy();
    if (!healthy) {
      throw ApiError.internal(
        "AI service is currently unavailable. Please try again later."
      );
    }

    try {
      // Send files to Python AI service for analysis
      const analysis = await aiService.analyze({
        files: project.files.map((f) => ({
          filename: f.filename,
          path: f.path,
          content: f.content,
          language: f.language,
        })),
        projectName: project.name,
      });

      // Store analysis result back in MongoDB
      project.metadata.lastAnalyzed = new Date();
      await project.save();

      res.status(200).json({
        success: true,
        message: "Codebase analyzed successfully.",
        data: {
          projectId: project._id,
          analysis,
        },
      });
    } catch (error: any) {
      // Handle specific timeout/connection errors
      if (error.code === "ECONNREFUSED") {
        throw ApiError.internal(
          "Cannot connect to AI service. Ensure it is running on " +
            "the configured port."
        );
      }
      if (error.code === "ECONNABORTED" || error.message?.includes("timeout")) {
        throw ApiError.internal(
          "AI service timed out. The codebase may be too large for " +
            "real-time analysis."
        );
      }
      throw error;
    }
  }
);

// ─── Ask AI (Embed) ──────────────────────────────────────────
export const askEmbed = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { projectId } = req.params;

    const project = await Project.findOne({
      _id: projectId,
      owner: req.user!._id,
    });

    if (!project) {
      throw ApiError.notFound("Project not found.");
    }

    if (!project.files || project.files.length === 0) {
      throw ApiError.badRequest("Project has no files to embed.");
    }

    const healthy = await aiService.isHealthy();
    if (!healthy) {
      throw ApiError.internal("AI service is currently unavailable.");
    }

    try {
      const result = await aiService.embed({
        projectId: String(projectId),
        files: project.files.map((f) => ({
          path: f.path,
          content: f.content,
          language: f.language,
        })),
      });

      project.metadata.lastAnalyzed = new Date();
      await project.save();

      res.status(200).json({
        success: true,
        message: `Embedded ${result.chunksProcessed} code chunks.`,
        data: result,
      });
    } catch (error: any) {
      if (error.code === "ECONNREFUSED") {
        throw ApiError.internal("Cannot connect to AI service.");
      }
      if (error.code === "ECONNABORTED" || error.message?.includes("timeout")) {
        throw ApiError.internal("AI service timed out during embedding.");
      }
      throw error;
    }
  }
);

// ─── Ask AI (Query/Search) ───────────────────────────────────
export const askQuery = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { projectId } = req.params;
    const { query, topK } = req.body;

    if (!query || !query.trim()) {
      throw ApiError.badRequest("Please provide a search query.");
    }

    // Verify project ownership
    const project = await Project.findOne({
      _id: projectId,
      owner: req.user!._id,
    });

    if (!project) {
      throw ApiError.notFound("Project not found.");
    }

    const healthy = await aiService.isHealthy();
    if (!healthy) {
      throw ApiError.internal("AI service is currently unavailable.");
    }

    try {
      const results = await aiService.query({
        projectId: String(projectId),
        query: query.trim(),
        topK: topK || 5,
      });

      res.status(200).json({
        success: true,
        data: {
          query: query.trim(),
          projectId,
          results,
        },
      });
    } catch (error: any) {
      if (error.code === "ECONNREFUSED") {
        throw ApiError.internal("Cannot connect to AI service.");
      }
      if (
        error.response?.status === 404 ||
        error.message?.includes("No embeddings found")
      ) {
        throw ApiError.badRequest(
          "No embeddings found for this project. Please run embed first."
        );
      }
      throw error;
    }
  }
);
