import mongoose, { Document, Schema, Types } from "mongoose";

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
      maxlength: [20000, "Message must be at most 20000 characters"],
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
