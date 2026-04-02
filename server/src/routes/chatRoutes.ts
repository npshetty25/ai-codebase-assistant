import { Router } from "express";
import { getChatHistory, postMessage } from "../controllers";
import { authenticate } from "../middlewares";

const router = Router();

// All chat routes require authentication
router.use(authenticate);

/**
 * @route   GET /api/chat/:projectId/history
 * @desc    Get chat history for a project (paginated)
 * @access  Private
 */
router.get("/:projectId/history", getChatHistory);

/**
 * @route   POST /api/chat/:projectId/message
 * @desc    Post a chat message (REST fallback for non-socket clients)
 * @access  Private
 */
router.post("/:projectId/message", postMessage);

export default router;
