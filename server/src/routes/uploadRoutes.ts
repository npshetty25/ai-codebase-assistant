import { Router } from "express";
import { uploadCodebase } from "../controllers";
import { authenticate, uploadZip } from "../middlewares";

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

export default router;
