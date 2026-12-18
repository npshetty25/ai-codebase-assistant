import { Request, Response } from "express";
import { Types } from "mongoose";
import { Project, ProjectFile } from "../models";
import { ApiError, asyncHandler } from "../utils";
import {
  aiService,
  cppAnalyzerService,
  describeAIError,
  getAccessibleProject,
  askProjectQuestion,
  streamProjectQuestion,
  streamProjectOverview,
  syncProjectIndex,
  projectFileSource,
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
    const project = await getAccessibleProject(req.params.projectId, req.user!._id, {
      minRole: "editor",
    });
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
// Re-embeds only files added, changed or deleted since the last embed.
// Body: { full?: true } rebuilds the whole index instead.
export const askEmbed = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id, {
      minRole: "editor",
    });
    // Files changed after this moment (filesChangedAt > embeddedAt) may be missing
    // from the index, so the project shows as outdated until the next embed
    const startedAt = new Date();

    try {
      const result = await syncProjectIndex(
        String(project._id),
        projectFileSource(project._id),
        { full: req.body?.full === true }
      );

      // Only these two fields: an upload during the embed keeps its filesChangedAt
      await Project.updateOne(
        { _id: project._id },
        {
          $set: {
            "metadata.embeddedAt": startedAt,
            "metadata.embeddedChunks": result.totalChunks,
          },
        }
      );

      res.status(200).json({
        success: true,
        message: result.message,
        data: { ...result, embeddedAt: startedAt },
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

// ─── Ask the AI (RAG answer) ─────────────────────────────────
// Body: { question: string, history?: [{ role: "user"|"assistant", content }] }

/** Keep the last 10 well-formed turns, with only the fields the AI needs. */
function parseHistory(raw: unknown): AskHistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (t: any) =>
        t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string"
    )
    .slice(-10)
    .map((t: any) => ({ role: t.role, content: t.content }));
}

export const askQuestion = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id);
    const history = parseHistory(req.body.history);

    const result = await askProjectQuestion(project, String(req.body.question ?? ""), history);

    res.status(200).json({ success: true, data: result });
  }
);

// Same as askQuestion, but streams the answer as Server-Sent Events:
// each event is `data: <AskStreamEvent JSON>`. Errors before the stream
// starts (no access, not indexed, AI service down) are normal JSON errors.
export const askQuestionStream = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id);
    const history = parseHistory(req.body.history);

    // Stop asking the AI if the browser goes away
    const abort = abortOnClose(res);

    const events = await streamProjectQuestion(
      project,
      String(req.body.question ?? ""),
      history,
      abort.signal,
      { agent: req.body.agent === true }
    );
    await sendEvents(res, events, abort.signal);
  }
);

/** Abort controller that fires when the browser goes away mid-response. */
function abortOnClose(res: Response) {
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abort.abort();
  });
  return abort;
}

/** Send events as Server-Sent Events (`data: <JSON>` each). */
async function sendEvents(res: Response, events: AsyncIterable<unknown>, signal: AbortSignal) {
  res.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // tell nginx not to buffer
  });
  res.flushHeaders();

  for await (const event of events) {
    if (signal.aborted) break;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  res.end();
}

// ─── Architecture overview ───────────────────────────────────
// The AI writes it from the file tree and key files; streamed as SSE like
// the answers above, then saved on the project (returned by GET /projects/:id).
export const generateOverview = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id, { minRole: "editor" });
    const abort = abortOnClose(res);
    const events = await streamProjectOverview(project, String(req.user!._id), abort.signal);
    await sendEvents(res, events, abort.signal);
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
