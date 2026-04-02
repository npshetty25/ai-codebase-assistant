import { Request, Response } from "express";
import { Project } from "../models";
import { ApiError, asyncHandler } from "../utils";

// ─── Create Project ──────────────────────────────────────────
export const createProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { name, description, language, repoUrl, files } = req.body;

    const project = await Project.create({
      name,
      description,
      language,
      repoUrl,
      files: files || [],
      owner: req.user!._id,
      metadata: {
        totalFiles: files?.length || 0,
        totalLines: files?.reduce(
          (sum: number, f: any) => sum + (f.content?.split("\n").length || 0),
          0
        ) || 0,
      },
    });

    res.status(201).json({
      success: true,
      message: "Project created successfully.",
      data: { project },
    });
  }
);

// ─── Get All Projects (owned by user) ────────────────────────
export const getProjects = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const skip = (page - 1) * limit;

    const filter: any = { owner: req.user!._id };

    // Optional status filter
    if (req.query.status) {
      filter.status = req.query.status;
    }

    const [projects, total] = await Promise.all([
      Project.find(filter)
        .select("-files.content") // Exclude file content from listings
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit),
      Project.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: {
        projects,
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

// ─── Get Single Project ──────────────────────────────────────
export const getProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await Project.findOne({
      _id: req.params.id,
      owner: req.user!._id,
    });

    if (!project) {
      throw ApiError.notFound("Project not found.");
    }

    res.status(200).json({
      success: true,
      data: { project },
    });
  }
);

// ─── Update Project ──────────────────────────────────────────
export const updateProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const allowedUpdates = ["name", "description", "language", "repoUrl", "status"];
    const updates: any = {};

    for (const key of allowedUpdates) {
      if (req.body[key] !== undefined) {
        updates[key] = req.body[key];
      }
    }

    const project = await Project.findOneAndUpdate(
      { _id: req.params.id, owner: req.user!._id },
      updates,
      { new: true, runValidators: true }
    );

    if (!project) {
      throw ApiError.notFound("Project not found.");
    }

    res.status(200).json({
      success: true,
      message: "Project updated successfully.",
      data: { project },
    });
  }
);

// ─── Delete Project ──────────────────────────────────────────
export const deleteProject = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const project = await Project.findOneAndDelete({
      _id: req.params.id,
      owner: req.user!._id,
    });

    if (!project) {
      throw ApiError.notFound("Project not found.");
    }

    res.status(200).json({
      success: true,
      message: "Project deleted successfully.",
    });
  }
);

// ─── Upload Files to Project ─────────────────────────────────
export const uploadFiles = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { files } = req.body;

    if (!files || !Array.isArray(files) || files.length === 0) {
      throw ApiError.badRequest("Please provide an array of files.");
    }

    const project = await Project.findOne({
      _id: req.params.id,
      owner: req.user!._id,
    });

    if (!project) {
      throw ApiError.notFound("Project not found.");
    }

    // Append files
    project.files.push(...files);

    // Recalculate metadata
    project.metadata.totalFiles = project.files.length;
    project.metadata.totalLines = project.files.reduce(
      (sum, f) => sum + (f.content?.split("\n").length || 0),
      0
    );

    await project.save();

    res.status(200).json({
      success: true,
      message: `${files.length} file(s) added to project.`,
      data: {
        metadata: project.metadata,
      },
    });
  }
);
