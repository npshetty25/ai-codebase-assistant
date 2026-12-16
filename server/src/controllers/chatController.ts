import { Request, Response } from "express";
import { ChatMessage, MAX_USER_MESSAGE_CHARS } from "../models";
import { ApiError, asyncHandler } from "../utils";
import { getAccessibleProject } from "../services";

// ─── Get Chat History ────────────────────────────────────────
export const getChatHistory = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id);

    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 50, 1), 200);
    const skip = (page - 1) * limit;

    const [messages, total] = await Promise.all([
      ChatMessage.find({ project: project._id })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ChatMessage.countDocuments({ project: project._id }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        messages: messages.reverse(), // Chronological order
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      },
    });
  }
);

// ─── Post a message (REST fallback for non-socket clients) ───
// Clients can only post "user" messages; "ai" and "system" messages are
// created by the server.
export const postMessage = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.projectId, req.user!._id);
    const { content, metadata } = req.body;

    if (typeof content !== "string" || !content.trim()) {
      throw ApiError.badRequest("Message content is required.");
    }
    if (content.trim().length > MAX_USER_MESSAGE_CHARS) {
      throw ApiError.badRequest(`Messages can be at most ${MAX_USER_MESSAGE_CHARS} characters.`);
    }

    const message = await ChatMessage.create({
      project: project._id,
      sender: req.user!._id,
      senderName: req.user!.name,
      content: content.trim(),
      type: "user",
      metadata: sanitizeMetadata(metadata),
    });

    res.status(201).json({ success: true, data: { message } });
  }
);

/**
 * Keep only the metadata fields a user may set.
 */
export function sanitizeMetadata(metadata: any) {
  if (!metadata || typeof metadata !== "object") return undefined;
  const out: { codeSnippet?: string; language?: string; filePath?: string } = {};
  if (typeof metadata.codeSnippet === "string") out.codeSnippet = metadata.codeSnippet.slice(0, 10000);
  if (typeof metadata.language === "string") out.language = metadata.language.slice(0, 50);
  if (typeof metadata.filePath === "string") out.filePath = metadata.filePath.slice(0, 500);
  return Object.keys(out).length ? out : undefined;
}
