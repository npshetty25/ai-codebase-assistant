import { Request, Response } from "express";
import { Types } from "mongoose";
import { Project, ProjectFile, ProjectInvite, ChatMessage, ProjectFileInput } from "../models";
import { ApiError, asyncHandler, contentHash } from "../utils";
import {
  aiService,
  cleanupExtraction,
  detectLanguage,
  getAccessibleProject,
  getProjectAccess,
  accessibleProjectsFilter,
  roleOf,
} from "../services";
import { evictFromProject } from "../sockets/chatHandler";

const countLines = (content: string) => (content ? content.split("\n").length : 0);

/**
 * Validate files sent as JSON and fill in defaults.
 */
function normalizeFiles(files: unknown): ProjectFileInput[] {
  if (!Array.isArray(files)) {
    throw ApiError.badRequest("files must be an array.");
  }
  return files.map((f: any, i: number) => {
    if (!f || typeof f.path !== "string" || !f.path.trim() || typeof f.content !== "string") {
      throw ApiError.badRequest(`File #${i + 1} needs a string "path" and "content".`);
    }
    const filePath = f.path.replace(/\\/g, "/").replace(/^\/+/, "");
    const filename = filePath.split("/").pop() || filePath;
    return {
      filename,
      path: filePath,
      content: f.content,
      language: typeof f.language === "string" ? f.language : detectLanguage(filename),
      sizeBytes: Buffer.byteLength(f.content, "utf8"),
      contentHash: contentHash(f.content),
    };
  });
}

/**
 * Recompute file and line totals from the ProjectFile collection.
 */
async function refreshTotals(projectId: Types.ObjectId) {
  const files = await ProjectFile.find({ project: projectId }).select("content").lean();
  return {
    totalFiles: files.length,
    totalLines: files.reduce((sum, f) => sum + countLines(f.content), 0),
  };
}

// ─── Create Project ──────────────────────────────────────────
export const createProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { name, description, language, repoUrl, files } = req.body;
    const fileInputs = files ? normalizeFiles(files) : [];

    const project = await Project.create({
      name,
      description,
      language,
      repoUrl,
      owner: req.user!._id,
      metadata: {
        totalFiles: fileInputs.length,
        totalLines: fileInputs.reduce((sum, f) => sum + countLines(f.content), 0),
      },
    });

    if (fileInputs.length) {
      await ProjectFile.insertMany(fileInputs.map((f) => ({ ...f, project: project._id })));
    }

    res.status(201).json({
      success: true,
      message: "Project created successfully.",
      data: { project },
    });
  }
);

// ─── Get All Projects (owned by or shared with the user) ─────
// Each project carries `role`: the user's role in it.
export const getProjects = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 10, 1), 100);
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = { ...accessibleProjectsFilter(req.user!._id) };
    if (typeof req.query.status === "string") {
      filter.status = req.query.status;
    }

    const [projects, total] = await Promise.all([
      Project.find(filter).select("-analysis -overview").sort({ updatedAt: -1 }).skip(skip).limit(limit),
      Project.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: {
        projects: projects.map((p) => ({ ...p.toJSON(), role: roleOf(p, req.user!._id) })),
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      },
    });
  }
);

// ─── Get Single Project (with file list, without contents) ───
export const getProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { project, role } = await getProjectAccess(req.params.id, req.user!._id);

    const files = await ProjectFile.find({ project: project._id })
      .select("filename path language sizeBytes -_id")
      .sort({ path: 1 })
      .lean();

    res.status(200).json({
      success: true,
      data: { project: { ...project.toJSON(), role, files } },
    });
  }
);

// ─── Get One File's Content ──────────────────────────────────
// GET /api/projects/:id/file?path=src/index.ts
export const getFileContent = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.id, req.user!._id);
    const filePath = req.query.path;
    if (typeof filePath !== "string" || !filePath) {
      throw ApiError.badRequest("Query parameter 'path' is required.");
    }

    const file = await ProjectFile.findOne({ project: project._id, path: filePath })
      .select("filename path content language sizeBytes -_id")
      .lean();
    if (!file) {
      throw ApiError.notFound("File not found in this project.");
    }

    res.status(200).json({ success: true, data: { file } });
  }
);

// ─── Update Project (editors and owner) ──────────────────────
export const updateProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { project, role } = await getProjectAccess(req.params.id, req.user!._id, {
      minRole: "editor",
    });

    const allowedUpdates = ["name", "description", "language", "repoUrl", "status"] as const;
    for (const key of allowedUpdates) {
      if (req.body[key] !== undefined) {
        project.set(key, req.body[key]);
      }
    }
    await project.save();

    res.status(200).json({
      success: true,
      message: "Project updated successfully.",
      data: { project: { ...project.toJSON(), role } },
    });
  }
);

// ─── Delete Project (owner only) ─────────────────────────────
// Removes the project and everything that belongs to it: files, chat,
// invites, extracted files on disk and the vector index in the AI service.
export const deleteProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await getAccessibleProject(req.params.id, req.user!._id, {
      withStoragePath: true,
      minRole: "owner",
    });

    await Promise.all([
      ProjectFile.deleteMany({ project: project._id }),
      ChatMessage.deleteMany({ project: project._id }),
      ProjectInvite.deleteMany({ project: project._id }),
    ]);

    if (project.storagePath) {
      try {
        cleanupExtraction(project.storagePath);
      } catch (err) {
        console.warn(`Could not remove ${project.storagePath}:`, err);
      }
    }

    // Best effort: the AI service may be down; an orphaned index is harmless
    aiService.deleteEmbeddings(String(project._id)).catch((err) => {
      console.warn(`Could not delete embeddings for ${project._id}:`, err.message);
    });

    await project.deleteOne();
    await evictFromProject(String(project._id), "This project was deleted.");

    res.status(200).json({
      success: true,
      message: "Project deleted successfully.",
    });
  }
);

// ─── Add / Replace Files (JSON) ──────────────────────────────
// Files with a path that already exists are replaced.
export const uploadFiles = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const fileInputs = normalizeFiles(req.body.files);
    if (fileInputs.length === 0) {
      throw ApiError.badRequest("Please provide an array of files.");
    }

    const project = await getAccessibleProject(req.params.id, req.user!._id, {
      minRole: "editor",
    });

    await ProjectFile.bulkWrite(
      fileInputs.map((f) => ({
        updateOne: {
          filter: { project: project._id, path: f.path },
          update: { $set: { ...f, project: project._id } },
          upsert: true,
        },
      }))
    );

    Object.assign(project.metadata, await refreshTotals(project._id));
    // The index no longer matches the files: the next embed re-indexes the changed ones
    project.metadata.filesChangedAt = new Date();
    await project.save();

    res.status(200).json({
      success: true,
      message: `${fileInputs.length} file(s) added to project.`,
      data: { metadata: project.metadata },
    });
  }
);
