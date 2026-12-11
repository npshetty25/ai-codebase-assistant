import { Router } from "express";
import {
  createProject,
  getProjects,
  getProject,
  updateProject,
  deleteProject,
  uploadFiles,
  getFileContent,
} from "../controllers";
import { authenticate } from "../middlewares";

const router = Router();

// All project routes require authentication
router.use(authenticate);

/**
 * @route   POST /api/projects
 * @desc    Create a new project
 * @access  Private
 */
router.post("/", createProject);

/**
 * @route   GET /api/projects
 * @desc    Get all projects owned by user
 * @access  Private
 */
router.get("/", getProjects);

/**
 * @route   GET /api/projects/:id
 * @desc    Get a single project by ID
 * @access  Private
 */
router.get("/:id", getProject);

/**
 * @route   GET /api/projects/:id/file?path=...
 * @desc    Get one file's content
 * @access  Private
 */
router.get("/:id/file", getFileContent);

/**
 * @route   PUT /api/projects/:id
 * @desc    Update a project
 * @access  Private
 */
router.put("/:id", updateProject);

/**
 * @route   DELETE /api/projects/:id
 * @desc    Delete a project
 * @access  Private
 */
router.delete("/:id", deleteProject);

/**
 * @route   POST /api/projects/:id/files
 * @desc    Upload files to a project
 * @access  Private
 */
router.post("/:id/files", uploadFiles);

export default router;
