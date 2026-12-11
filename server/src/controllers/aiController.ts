import { Request, Response } from "express";
import { Types } from "mongoose";
import { ProjectFile } from "../models";
import { ApiError, asyncHandler } from "../utils";
import {
  aiService,
  cppAnalyzerService,
  describeAIError,
  getAccessibleProject,
  askProjectQuestion,
  AskHistoryTurn,
} from "../services";

/**
 * Load all files of a project (with content) for sending to the AI service.
 */
async function loadFiles(projectId: Types.ObjectId) {
  const files = await ProjectFile.find({ project: projectId })
    .select("filename path content language -_id")
    .lean();
  if (files.length === 0) {
    throw ApiError.badRequest("Project has no files.");
  }
  return files;
}

/**
 * Rethrow an AI-service failure as an ApiError the client can show.
 */
function toApiError(error: unknown): never {
  if (error instanceof ApiError) throw error;
  const { status, message } = describeAIError(error);
  throw new ApiError(status, message, status < 500);
}

// ─── Analyze ─────────────────────────────────────────────────
export const askAnalyze = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id);
    const files = await loadFiles(project._id);

    try {
      const analysis = await aiService.analyze({ files, projectName: project.name });

      project.analysis = analysis as unknown as Record<string, unknown>;
      project.metadata.lastAnalyzed = new Date();
      project.markModified("analysis");
      await project.save();

      res.status(200).json({
        success: true,
        message: "Codebase analyzed successfully.",
        data: { projectId: project._id, analysis },
      });
    } catch (error) {
      toApiError(error);
    }
  }
);

// ─── Embed ───────────────────────────────────────────────────
export const askEmbed = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id);
    const files = await loadFiles(project._id);

    try {
      const result = await aiService.embed({
        projectId: String(project._id),
        files: files.map(({ path, content, language }) => ({ path, content, language })),
      });

      project.metadata.embeddedAt = new Date();
      project.metadata.embeddedChunks = result.chunksProcessed;
      await project.save();

      res.status(200).json({
        success: true,
        message: `Embedded ${result.chunksProcessed} code chunks.`,
        data: { ...result, embeddedAt: project.metadata.embeddedAt },
      });
    } catch (error) {
      toApiError(error);
    }
  }
);

// ─── Semantic Search ─────────────────────────────────────────
export const askQuery = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { query, topK } = req.body;
    if (typeof query !== "string" || !query.trim()) {
      throw ApiError.badRequest("Please provide a search query.");
    }

    const project = await getAccessibleProject(req.params.projectId, req.user!._id);
    if (!project.metadata.embeddedAt) {
      throw ApiError.badRequest("No embeddings found for this project. Please run embed first.");
    }

    try {
      const results = await aiService.query({
        projectId: String(project._id),
        query: query.trim(),
        topK: Math.min(Math.max(Number(topK) || 5, 1), 20),
      });

      res.status(200).json({
        success: true,
        data: { query: query.trim(), projectId: project._id, results },
      });
    } catch (error) {
      toApiError(error);
    }
  }
);

// ─── Ask Claude (RAG answer) ─────────────────────────────────
// Body: { question: string, history?: [{ role: "user"|"assistant", content }] }
export const askQuestion = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id);

    const history: AskHistoryTurn[] = Array.isArray(req.body.history)
      ? req.body.history
          .filter(
            (t: any) =>
              t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string"
          )
          .slice(-10)
      : [];

    const result = await askProjectQuestion(project, String(req.body.question ?? ""), history);

    res.status(200).json({ success: true, data: result });
  }
);

// ─── C++ Static Analysis ─────────────────────────────────────
export const runCppAnalysis = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id, {
      withStoragePath: true,
    });

    if (!project.storagePath) {
      throw ApiError.badRequest(
        "This project was not uploaded as a zip, so there are no files on disk to analyze."
      );
    }

    try {
      const analysis = await cppAnalyzerService.analyzeDirectory(project.storagePath);
      res.status(200).json({
        success: true,
        message: "Static analysis completed.",
        data: { projectId: project._id, analysis },
      });
    } catch (error: any) {
      throw ApiError.internal(`Static analysis failed: ${error.message}`);
    }
  }
);
