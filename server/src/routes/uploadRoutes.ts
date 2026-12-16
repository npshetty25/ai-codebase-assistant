import { Router } from "express";
import { uploadCodebase, importFromGitHub } from "../controllers";
import { authenticate, uploadZip, rateLimit } from "../middlewares";

const router = Router();

// All upload routes require authentication
router.use(authenticate);

/**
 * @route   POST /api/upload/codebase
 * @desc    Upload a zip file containing codebase, extracts and stores
 * @access  Private
 * @body    name (required), description, language
 * @file    codebase (.zip, max 50MB)
 */
router.post("/codebase", uploadZip, uploadCodebase);

// GitHub allows 60 unauthenticated API calls per hour per server IP
const githubLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many GitHub imports. Please wait a few minutes.",
});

/**
 * @route   POST /api/upload/github
 * @desc    Import a public GitHub repository (downloads its zip archive)
 * @access  Private
 * @body    repoUrl (required), branch, name, description
 */
router.post("/github", githubLimiter, importFromGitHub);

export default router;
