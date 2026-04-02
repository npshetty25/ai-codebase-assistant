import { Request, Response } from "express";
import { User } from "../models";
import { generateToken, ApiError, asyncHandler } from "../utils";

// ─── Register ────────────────────────────────────────────────
export const register = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { name, email, password } = req.body;

    // Check if user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      throw ApiError.conflict("An account with this email already exists.");
    }

    // Create user (password hashing handled by pre-save hook)
    const user = await User.create({ name, email, password });

    // Generate JWT
    const token = generateToken(user);

    res.status(201).json({
      success: true,
      message: "Account created successfully.",
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
        token,
      },
    });
  }
);

// ─── Login ───────────────────────────────────────────────────
export const login = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { email, password } = req.body;

    if (!email || !password) {
      throw ApiError.badRequest("Please provide email and password.");
    }

    // Find user with password field included
    const user = await User.findOne({ email }).select("+password");
    if (!user) {
      throw ApiError.unauthorized("Invalid email or password.");
    }

    // Validate password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      throw ApiError.unauthorized("Invalid email or password.");
    }

    const token = generateToken(user);

    res.status(200).json({
      success: true,
      message: "Login successful.",
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
        token,
      },
    });
  }
);

// ─── Get Current User ────────────────────────────────────────
export const getMe = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    res.status(200).json({
      success: true,
      data: { user: req.user },
    });
  }
);
