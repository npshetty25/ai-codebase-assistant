import express from "express";
import cors from "cors";
import fs from "fs";
import http from "http";
import path from "path";
import { Server as SocketIOServer } from "socket.io";
import { env, connectDB } from "./config";
import routes from "./routes";
import { errorHandler } from "./middlewares";
import { initializeSockets } from "./sockets";
import { aiService } from "./services";

// ─── Express App ─────────────────────────────────────────────
const app = express();
app.set("trust proxy", 1); // correct client IPs behind nginx/docker for rate limiting

// CLIENT_URL may list several origins separated by commas
const allowedOrigins = env.CLIENT_URL.split(",").map((o) => o.trim()).filter(Boolean);
const server = http.createServer(app);

// ─── Socket.io Setup ─────────────────────────────────────────
const io = new SocketIOServer(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true, // the auth cookie
  },
  maxHttpBufferSize: 1e7, // 10MB max payload for socket messages
});

// ─── Global Middlewares ──────────────────────────────────────
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// ─── Health Check ────────────────────────────────────────────
app.get("/api/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "AI Codebase Assistant API is running.",
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});

// ─── API Routes ──────────────────────────────────────────────
app.use("/api", routes);

// ─── The app itself (optional, see CLIENT_DIR) ───────────────
if (env.CLIENT_DIR) {
  const clientDir = path.resolve(env.CLIENT_DIR);
  const indexHtml = path.join(clientDir, "index.html");
  if (fs.existsSync(indexHtml)) {
    // Hashed build files never change
    app.use("/assets", express.static(path.join(clientDir, "assets"), { immutable: true, maxAge: "1y" }));
    app.use(express.static(clientDir, { index: false }));
    // Single-page app: other pages load index.html and React Router takes over
    app.get(/^\/(?!api(?:\/|$)|socket\.io(?:\/|$)).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(indexHtml);
    });
  } else {
    console.warn(`CLIENT_DIR is set but ${indexHtml} doesn't exist: not serving the app.`);
  }
}

// ─── 404 Handler ─────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found.",
  });
});

// ─── Global Error Handler (must be last middleware) ──────────
app.use(errorHandler);

// ─── Initialize Socket.io Handlers ──────────────────────────
initializeSockets(io);

// ─── Start Server ────────────────────────────────────────────
const start = async () => {
  await connectDB();

  server.listen(env.PORT, () => {
    console.log(`
╔══════════════════════════════════════════════════╗
║   🚀 AI Codebase Assistant API                  ║
║   📡 Port:        ${String(env.PORT).padEnd(30)}║
║   🌍 Environment: ${env.NODE_ENV.padEnd(30)}║
║   📂 API Base:    /api                           ║
║   🔌 WebSocket:   Ready                          ║
║   🤖 AI Service:  ${env.AI_SERVICE_URL.padEnd(30)}║
╚══════════════════════════════════════════════════╝
    `);
    aiService.wake();
  });
};

start().catch((err) => {
  console.error("❌ Failed to start server:", err);
  process.exit(1);
});

export { app, server, io };
