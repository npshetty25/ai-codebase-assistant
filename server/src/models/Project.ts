import mongoose, { Document, Schema, Types } from "mongoose";

// ─── Interface ───────────────────────────────────────────────
// File contents are stored in the ProjectFile collection, not here.

/** Roles a member can be given. The owner is stored separately in `owner`. */
export type MemberRole = "editor" | "viewer";
export const MEMBER_ROLES: readonly MemberRole[] = ["editor", "viewer"];

export interface IProjectMember {
  user: Types.ObjectId;
  role: MemberRole;
  addedAt: Date;
}

export interface IProject extends Document {
  name: string;
  description: string;
  owner: Types.ObjectId;
  members: IProjectMember[];
  language: string;
  repoUrl?: string;
  /** Branch, tag or commit imported from repoUrl */
  repoRef?: string;
  storagePath?: string;
  uploadedZip?: string;
  status: "active" | "archived" | "processing";
  metadata: {
    totalFiles: number;
    totalLines: number;
    lastAnalyzed?: Date;
    /** When the index was last brought up to date (time its file list was read) */
    embeddedAt?: Date;
    embeddedChunks?: number;
    /** Last time files were added or replaced; later than embeddedAt = index outdated */
    filesChangedAt?: Date;
  };
  analysis?: Record<string, unknown>;
  /** Architecture overview written by the AI (Markdown with a Mermaid diagram) */
  overview?: {
    content: string;
    model: string;
    generatedAt: Date;
    generatedBy?: Types.ObjectId;
  };
  createdAt: Date;
  updatedAt: Date;
}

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
    // People the owner shared the project with (added by accepting an invite)
    members: {
      type: [
        new Schema<IProjectMember>(
          {
            user: { type: Schema.Types.ObjectId, ref: "User", required: true },
            role: { type: String, enum: MEMBER_ROLES, required: true },
            addedAt: { type: Date, default: Date.now },
          },
          { _id: false }
        ),
      ],
      default: [],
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
    repoRef: {
      type: String,
      trim: true,
      maxlength: 200,
    },
    storagePath: {
      type: String,
      trim: true,
      // Only on projects stored by older versions, which kept an extracted copy
      // on disk. Removed on the next sync or delete. Never sent to clients.
      select: false,
    },
    uploadedZip: {
      type: String,
      trim: true,
    },
    status: {
      type: String,
      enum: ["active", "archived", "processing"],
      default: "active",
    },
    metadata: {
      totalFiles: { type: Number, default: 0 },
      totalLines: { type: Number, default: 0 },
      lastAnalyzed: { type: Date },
      embeddedAt: { type: Date },
      embeddedChunks: { type: Number },
      filesChangedAt: { type: Date },
    },
    // Last result of the /analyze call, so the UI can show it after a reload
    analysis: { type: Schema.Types.Mixed },
    overview: {
      type: new Schema(
        {
          content: { type: String, required: true },
          model: { type: String, required: true },
          generatedAt: { type: Date, required: true },
          generatedBy: { type: Schema.Types.ObjectId, ref: "User" },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        const obj = ret as Record<string, unknown>;
        delete obj.__v;
        delete obj.storagePath;
        return obj;
      },
    },
  }
);

// ─── Indexes ─────────────────────────────────────────────────
projectSchema.index({ owner: 1, status: 1 });
projectSchema.index({ "members.user": 1 });
// MongoDB text indexes treat a field called "language" as the text-search
// language, and reject values like "javascript". Point the override at a
// field we never set so the project's programming language is ignored.
projectSchema.index(
  { name: "text", description: "text" },
  { name: "project_text_search", language_override: "textSearchLanguage" }
);

// ─── Export ──────────────────────────────────────────────────
export const Project = mongoose.model<IProject>("Project", projectSchema);
