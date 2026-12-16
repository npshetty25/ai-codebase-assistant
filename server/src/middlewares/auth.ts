import { Request, Response, NextFunction } from "express";
import { verifyToken, ApiError, tokenFromHeaders, CSRF_HEADER } from "../utils";
import { User, IUser } from "../models";

// Extend Express Request to carry authenticated user
declare global {
  namespace Express {
    interface Request {
      user?: IUser;
    }
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Authentication middleware.
 * Takes the JWT from the Authorization header (Bearer) or the auth cookie,
 * verifies it, and attaches the user document to req.user.
 *
 * Cookies are sent by the browser automatically, so a cookie-authenticated
 * request that changes something must also carry X-Requested-With. Other
 * sites can't add that header without a CORS preflight, which only allowed
 * origins pass (CSRF protection on top of SameSite).
 */
export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const found = tokenFromHeaders(req.headers);
    if (!found) {
      throw ApiError.unauthorized("Access denied. No token provided.");
    }
    if (found.via === "cookie" && !SAFE_METHODS.has(req.method) && !req.headers[CSRF_HEADER]) {
      throw ApiError.forbidden("Missing X-Requested-With header.");
    }

    let decoded;
    try {
      decoded = verifyToken(found.token);
    } catch {
      throw ApiError.unauthorized("Your session has expired. Please sign in again.");
    }

    const user = await User.findById(decoded.id).select("-password");
    if (!user) {
      throw ApiError.unauthorized("User belonging to this token no longer exists.");
    }

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Role-based authorization middleware factory.
 * Usage: authorize("admin", "superadmin")
 */
export const authorize = (...roles: string[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(ApiError.unauthorized("Not authenticated."));
    }
    if (!roles.includes(req.user.role)) {
      return next(
        ApiError.forbidden("You do not have permission to perform this action.")
      );
    }
    next();
  };
};
