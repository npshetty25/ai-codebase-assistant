import { Router } from "express";
import { register, login, getMe, logout } from "../controllers";
import { authenticate, rateLimit } from "../middlewares";

const router = Router();

// 20 attempts per IP per 15 minutes for login and register
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many attempts. Please wait a few minutes and try again.",
});

/**
 * @route   POST /api/auth/register
 * @desc    Register a new user
 * @access  Public
 */
router.post("/register", authLimiter, register);

/**
 * @route   POST /api/auth/login
 * @desc    Login user and return JWT
 * @access  Public
 */
router.post("/login", authLimiter, login);

/**
 * @route   GET /api/auth/me
 * @desc    Get current authenticated user
 * @access  Private
 */
router.get("/me", authenticate, getMe);

/**
 * @route   POST /api/auth/logout
 * @desc    Clear the auth cookie
 * @access  Public
 */
router.post("/logout", logout);

export default router;
