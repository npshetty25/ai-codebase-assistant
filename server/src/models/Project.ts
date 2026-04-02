import mongoose, { Document, Schema, Types } from "mongoose";

// ─── Interface ───────────────────────────────────────────────
export interface IProject extends Document {
  name: string;
  description: string;
  owner: Types.ObjectId;
  language: string;
  repoUrl?: string;
  storagePath?: string;
  uploadedZip?: string;
  files: IProjectFile[];
  status: "active" | "archived" | "processing";
  metadata: {
    totalFiles: number;
    totalLines: number;
    lastAnalyzed?: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface IProjectFile {
  filename: string;
  path: string;
  content: string;
  language: string;
  sizeBytes: number;
}

// ─── Sub-Schema ──────────────────────────────────────────────
const projectFileSchema = new Schema<IProjectFile>(
  {
    filename: { type: String, required: true },
    path: { type: String, required: true },
    content: { type: String, required: true },
    language: { type: String, default: "plaintext" },
    sizeBytes: { type: Number, default: 0 },
  },
  { _id: false }
);

// ─── Schema ──────────────────────────────────────────────────
const projectSchema = new Schema<IProject>(
  {
    name: {
      type: String,
      required: [true, "Project name is required"],
      trim: true,
      maxlength: [100, "Project name must be at most 100 characters"],
    },
    description: {
      type: String,
      default: "",
      maxlength: [500, "Description must be at most 500 characters"],
    },
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Project must have an owner"],
      index: true,
    },
    language: {
      type: String,
      default: "javascript",
      trim: true,
    },
    repoUrl: {
      type: String,
      trim: true,
    },
    storagePath: {
      type: String,
      trim: true,
    },
    uploadedZip: {
      type: String,
      trim: true,
    },
    files: [projectFileSchema],
    status: {
      type: String,
      enum: ["active", "archived", "processing"],
      default: "active",
    },
    metadata: {
      totalFiles: { type: Number, default: 0 },
      totalLines: { type: Number, default: 0 },
      lastAnalyzed: { type: Date },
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
projectSchema.index({ owner: 1, status: 1 });
projectSchema.index({ name: "text", description: "text" });

// ─── Export ──────────────────────────────────────────────────
export const Project = mongoose.model<IProject>("Project", projectSchema);
