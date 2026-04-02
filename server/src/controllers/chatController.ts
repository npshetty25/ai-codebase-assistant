import { Request, Response } from "express";
import { ChatMessage } from "../models";
import { ApiError, asyncHandler } from "../utils";

// ─── Get Chat History ────────────────────────────────────────
export const getChatHistory = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { projectId } = req.params;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 50;
    const skip = (page - 1) * limit;

    const [messages, total] = await Promise.all([
      ChatMessage.find({ project: projectId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ChatMessage.countDocuments({ project: projectId }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        messages: messages.reverse(), // Chronological order
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
    });
  }
);

// ─── Post a message (REST fallback for non-socket clients) ───
export const postMessage = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { projectId } = req.params;
    const { content, type, metadata } = req.body;

    if (!content || !content.trim()) {
      throw ApiError.badRequest("Message content is required.");
    }

    const message = await ChatMessage.create({
      project: projectId,
      sender: req.user!._id,
      senderName: req.user!.name,
      content: content.trim(),
      type: type || "user",
      metadata,
    } as any);

    res.status(201).json({
      success: true,
      data: { message },
    });
  }
);
