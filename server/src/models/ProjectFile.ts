import mongoose, { Document, Schema, Types } from "mongoose";

// ─── Interface ───────────────────────────────────────────────
// Source files live in their own collection (one document per file) so a
// large codebase never runs into MongoDB's 16 MB per-document limit.
export interface IProjectFile extends Document {
  project: Types.ObjectId;
  filename: string;
  path: string;
  content: string;
  language: string;
  sizeBytes: number;
  /** SHA-256 of content: tells the AI service which files changed */
  contentHash?: string;
}

// Shape used when creating files (no Mongoose document fields)
export interface ProjectFileInput {
  filename: string;
  path: string;
  content: string;
  language: string;
  sizeBytes: number;
  contentHash: string;
}

// ─── Schema ──────────────────────────────────────────────────
const projectFileSchema = new Schema<IProjectFile>(
  {
    project: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
      index: true,
    },
    filename: { type: String, required: true },
    path: { type: String, required: true },
    content: { type: String, default: "" },
    language: { type: String, default: "plaintext" },
    sizeBytes: { type: Number, default: 0 },
    // Missing on files stored before incremental indexing: filled in on embed
    contentHash: { type: String },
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

projectFileSchema.index({ project: 1, path: 1 }, { unique: true });

export const ProjectFile = mongoose.model<IProjectFile>(
  "ProjectFile",
  projectFileSchema
);
