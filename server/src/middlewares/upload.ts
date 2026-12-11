import multer from "multer";
import path from "path";
import fs from "fs";
import { ApiError } from "../utils";
import { env } from "../config";

// ─── Upload Directory ────────────────────────────────────────
const UPLOAD_DIR = env.UPLOAD_DIR
  ? path.resolve(env.UPLOAD_DIR)
  : path.resolve(__dirname, "../../uploads");
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// ─── Storage Config ──────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    // Never trust the client's file name; always save as .zip
    cb(null, `${file.fieldname}-${uniqueSuffix}.zip`);
  },
});

// ─── File Filter ─────────────────────────────────────────────
const zipFilter = (
  _req: Express.Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
) => {
  const allowed = [
    "application/zip",
    "application/x-zip-compressed",
    "application/x-zip",
    "multipart/x-zip",
  ];

  if (allowed.includes(file.mimetype) || file.originalname.toLowerCase().endsWith(".zip")) {
    cb(null, true);
  } else {
    cb(ApiError.badRequest("Only .zip files are allowed."));
  }
};

// ─── Upload Middleware ───────────────────────────────────────
// 50 MB file size limit
export const uploadZip = multer({
  storage,
  fileFilter: zipFilter,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB
  },
}).single("codebase");

export { UPLOAD_DIR };
