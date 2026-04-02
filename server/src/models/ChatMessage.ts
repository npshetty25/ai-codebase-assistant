import mongoose, { Document, Schema, Types } from "mongoose";

// ─── Interface ───────────────────────────────────────────────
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
      maxlength: [5000, "Message must be at most 5000 characters"],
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
