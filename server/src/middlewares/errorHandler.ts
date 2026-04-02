import { Request, Response, NextFunction } from "express";
import { ApiError } from "../utils";
import { env } from "../config";

/**
 * Global error handling middleware.
 * Catches all errors thrown or passed via next() and returns
 * a consistent JSON error response.
 */
export const errorHandler = (
  err: Error | ApiError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  // Default values
  let statusCode = 500;
  let message = "Internal Server Error";
  let stack: string | undefined;

  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    message = err.message;
  } else if (err.name === "ValidationError") {
    // Mongoose validation error
    statusCode = 400;
    message = err.message;
  } else if (err.name === "CastError") {
    // Mongoose bad ObjectId
    statusCode = 400;
    message = "Invalid resource ID format";
  } else if ((err as any).code === 11000) {
    // MongoDB duplicate key
    statusCode = 409;
    message = "Duplicate field value. This resource already exists.";
  } else if (err.name === "JsonWebTokenError") {
    statusCode = 401;
    message = "Invalid token. Please authenticate again.";
  } else if (err.name === "TokenExpiredError") {
    statusCode = 401;
    message = "Token expired. Please log in again.";
  } else {
    message = err.message || message;
  }

  // Include stack trace only in development
  if (env.NODE_ENV === "development") {
    stack = err.stack;
  }

  res.status(statusCode).json({
    success: false,
    statusCode,
    message,
    ...(stack && { stack }),
  });
};
