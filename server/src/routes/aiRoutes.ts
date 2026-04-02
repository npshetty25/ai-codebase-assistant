import { Router } from "express";
import { authenticate } from "../middlewares";

// Import directly to avoid circular dependency issues
import { askAnalyze, askEmbed, askQuery } from "../controllers/aiController";

const router = Router();

// All AI routes require authentication
router.use(authenticate);

/**
 * @route   POST /api/ask/:projectId/analyze
 * @desc    Send project codebase to AI for analysis
 * @access  Private
 */
router.post("/:projectId/analyze", askAnalyze);

/**
 * @route   POST /api/ask/:projectId/embed
 * @desc    Generate and store embeddings for a project
 * @access  Private
 */
router.post("/:projectId/embed", askEmbed);

/**
 * @route   POST /api/ask/:projectId/query
 * @desc    Semantic search over embedded codebase
 * @access  Private
 * @body    { query: string, topK?: number }
 */
router.post("/:projectId/query", askQuery);

export default router;
