import mongoose, { Document, Schema, Types } from "mongoose";

/** Longest message a user can send. */
export const MAX_USER_MESSAGE_CHARS = 20000;
/** Longest stored AI answer (Claude can write up to CLAUDE_MAX_TOKENS tokens). */
export const MAX_AI_MESSAGE_CHARS = 100000;

// ─── Interface ───────────────────────────────────────────────
// A code location an AI answer was based on
export interface ChatSource {
  path: string;
  startLine: number;
  endLine: number;
  score?: number;
}

export interface IChatMessage extends Document {
  project: Types.ObjectId;
  sender: Types.ObjectId;
  senderName: string;
  content: string;
  type: "user" | "ai" | "system";
  metadata?: {
    codeSnippet?: string;
    language?: string;
    filePath?: string;
    sources?: ChatSource[];
  };
  createdAt: Date;
  updatedAt: Date;
}

// ─── Schema ──────────────────────────────────────────────────
const chatMessageSchema = new Schema<IChatMessage>(
  {
    project: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: [true, "Message must belong to a project"],
      index: true,
    },
    sender: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Message must have a sender"],
    },
    senderName: {
      type: String,
      required: true,
      trim: true,
    },
    content: {
      type: String,
      required: [true, "Message content is required"],
      // User messages are limited to MAX_USER_MESSAGE_CHARS where they are created
      maxlength: [MAX_AI_MESSAGE_CHARS, `Message must be at most ${MAX_AI_MESSAGE_CHARS} characters`],
    },
    type: {
      type: String,
      enum: ["user", "ai", "system"],
      default: "user",
    },
    metadata: {
      codeSnippet: { type: String },
      language: { type: String },
      filePath: { type: String },
      sources: [
        {
          _id: false,
          path: { type: String },
          startLine: { type: Number },
          endLine: { type: Number },
          score: { type: Number },
        },
      ],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        const obj = ret as Record<string, unknown>;
        delete obj.__v;
        return obj;
      },
    },
  }
);

// ─── Indexes ─────────────────────────────────────────────────
chatMessageSchema.index({ project: 1, createdAt: -1 });

// ─── Export ──────────────────────────────────────────────────
export const ChatMessage = mongoose.model<IChatMessage>(
  "ChatMessage",
  chatMessageSchema
);
