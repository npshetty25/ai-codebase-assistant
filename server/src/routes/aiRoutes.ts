import { Router } from "express";
import { authenticate, rateLimit } from "../middlewares";

// Import directly to avoid circular dependency issues
import {
  askAnalyze,
  askEmbed,
  askQuery,
  askQuestion,
  askQuestionStream,
  generateOverview,
  runCppAnalysis,
} from "../controllers/aiController";

const router = Router();

router.use(authenticate);

// AI calls use a limited (free) quota: 30 questions per IP per 5 minutes
const askLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 30,
  message: "You're asking questions too quickly. Please wait a moment.",
});

/** POST /api/ask/:projectId/analyze      Language and size summary */
router.post("/:projectId/analyze", askAnalyze);

/** POST /api/ask/:projectId/embed        Build the vector index for search and Q&A */
router.post("/:projectId/embed", askEmbed);

/** POST /api/ask/:projectId/query        Semantic code search */
router.post("/:projectId/query", askQuery);

/** POST /api/ask/:projectId/question     Ask the AI about the code (RAG) */
router.post("/:projectId/question", askLimiter, askQuestion);

/** POST /api/ask/:projectId/question/stream  Same, streamed as Server-Sent Events */
router.post("/:projectId/question/stream", askLimiter, askQuestionStream);

/** POST /api/ask/:projectId/overview/stream  The AI writes an architecture overview (editors; SSE) */
router.post("/:projectId/overview/stream", askLimiter, generateOverview);

/** POST /api/ask/:projectId/cpp-analyze  Run the native static analyzer */
router.post("/:projectId/cpp-analyze", runCppAnalysis);

export default router;
