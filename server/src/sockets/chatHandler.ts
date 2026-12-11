import { Server as SocketIOServer, Socket } from "socket.io";
import { Types } from "mongoose";
import { ChatMessage, ChatSource, User } from "../models";
import { verifyToken, ApiError } from "../utils";
import { getAccessibleProject, streamProjectQuestion, AskHistoryTurn } from "../services";
import { sanitizeMetadata } from "../controllers/chatController";
import { batchDeltas } from "./batchDeltas";

interface SocketUser {
  id: string;
  name: string;
  email: string;
}

// Messages starting with this prefix are also sent to Claude
const AI_PREFIX = /^@ai\b\s*/i;

// Active users per room: room -> userId -> { open sockets, display name }
const activeRooms = new Map<string, Map<string, { sockets: number; name: string }>>();

const roomName = (projectId: string) => `project:${projectId}`;

function addToRoom(room: string, user: SocketUser) {
  if (!activeRooms.has(room)) activeRooms.set(room, new Map());
  const users = activeRooms.get(room)!;
  const entry = users.get(user.id);
  users.set(user.id, { sockets: (entry?.sockets ?? 0) + 1, name: user.name });
}

/** Returns true if this was the user's last socket in the room. */
function removeFromRoom(room: string, userId: string): boolean {
  const users = activeRooms.get(room);
  const entry = users?.get(userId);
  if (!users || !entry) return false;
  if (entry.sockets > 1) {
    entry.sockets -= 1;
    return false;
  }
  users.delete(userId);
  if (users.size === 0) activeRooms.delete(room);
  return true;
}

const activeUsers = (room: string) =>
  Array.from(activeRooms.get(room)?.entries() ?? []).map(([id, u]) => ({ id, name: u.name }));

/**
 * Last few user/AI messages of a room, as Claude conversation turns.
 */
async function loadHistory(projectId: Types.ObjectId, excludeId: Types.ObjectId): Promise<AskHistoryTurn[]> {
  const recent = await ChatMessage.find({
    project: projectId,
    type: { $in: ["user", "ai"] },
    _id: { $ne: excludeId },
  })
    .sort({ createdAt: -1 })
    .limit(8)
    .lean();

  return recent.reverse().map((m) => ({
    role: m.type === "ai" ? "assistant" : "user",
    content: m.type === "ai" ? m.content : m.content.replace(AI_PREFIX, ""),
  }));
}

const NO_ACCESS = "You don't have access to this project.";

let ioRef: SocketIOServer | null = null;

/**
 * Take users out of a project's chat room right away, e.g. when they are
 * removed from the project or it is deleted. Their sockets get
 * `chat:removed { projectId, message }`. With no userId, everyone is removed.
 * (Single process: only sockets connected to this server are affected.)
 */
export async function evictFromProject(
  projectId: string,
  message: string,
  userId?: string
): Promise<void> {
  if (!ioRef) return;
  const sockets = await ioRef.in(roomName(projectId)).fetchSockets();
  for (const remote of sockets) {
    if (userId && remote.data.user?.id !== userId) continue;
    remote.emit("chat:removed", { projectId, message });
    const local = ioRef.sockets.sockets.get(remote.id);
    if (local?.data.leaveProject) local.data.leaveProject(projectId);
    else remote.leave(roomName(projectId));
  }
}

/**
 * Register all chat-related Socket.io events.
 */
export function registerChatHandlers(io: SocketIOServer): void {
  ioRef = io;

  // ─── Authentication Middleware ───────────────────────────
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      if (!token) {
        return next(new Error("Authentication required."));
      }

      const decoded = verifyToken(token);
      const user = await User.findById(decoded.id).select("-password");
      if (!user) {
        return next(new Error("User not found."));
      }

      socket.data.user = {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
      } satisfies SocketUser;

      next();
    } catch {
      next(new Error("Invalid or expired token."));
    }
  });

  // ─── Connection Handler ─────────────────────────────────
  io.on("connection", (socket: Socket) => {
    const user = socket.data.user as SocketUser;
    // Projects this socket has been allowed to join
    const joined = new Set<string>();

    const fail = (message: string) => socket.emit("chat:error", { message });

    // ── Join a project chat room ──────────────────────────
    socket.on("chat:join", async (projectId: unknown) => {
      try {
        const project = await getAccessibleProject(projectId, user.id);
        const id = String(project._id);
        const room = roomName(id);
        if (joined.has(id)) return;

        joined.add(id);
        socket.join(room);
        addToRoom(room, user);

        socket.to(room).emit("chat:user-joined", {
          userId: user.id,
          userName: user.name,
          activeUsers: activeUsers(room),
        });
        socket.emit("chat:room-info", { projectId: id, activeUsers: activeUsers(room) });
      } catch {
        fail(NO_ACCESS);
      }
    });

    // ── Leave a project chat room ─────────────────────────
    const leave = (projectId: string) => {
      if (!joined.has(projectId)) return;
      joined.delete(projectId);
      const room = roomName(projectId);
      socket.leave(room);
      if (removeFromRoom(room, user.id)) {
        socket.to(room).emit("chat:user-left", {
          userId: user.id,
          userName: user.name,
          activeUsers: activeUsers(room),
        });
      }
    };

    socket.on("chat:leave", (projectId: unknown) => {
      if (typeof projectId === "string") leave(projectId);
    });

    // Lets evictFromProject() remove this socket from a room
    socket.data.leaveProject = leave;

    // ── Send a message ────────────────────────────────────
    socket.on(
      "chat:message",
      async (data: { projectId?: unknown; content?: unknown; metadata?: unknown }) => {
        const projectId = typeof data?.projectId === "string" ? data.projectId : "";
        if (!joined.has(projectId)) {
          return fail("Join the project chat before sending messages.");
        }
        if (typeof data.content !== "string" || !data.content.trim()) return;

        const room = roomName(projectId);
        const content = data.content.trim();

        // Access can change while the socket is in the room (member removed,
        // project deleted), so check it again for every message.
        let project;
        try {
          project = await getAccessibleProject(projectId, user.id);
        } catch {
          leave(projectId);
          socket.emit("chat:removed", { projectId, message: NO_ACCESS });
          return;
        }

        let userMessage;
        try {
          userMessage = await ChatMessage.create({
            project: projectId,
            sender: user.id,
            senderName: user.name,
            content,
            type: "user", // clients can never create ai/system messages
            metadata: sanitizeMetadata(data.metadata),
          });
          io.to(room).emit("chat:message", userMessage.toJSON());
        } catch {
          return fail("Failed to send message.");
        }

        if (!AI_PREFIX.test(content)) return;

        // ── Ask Claude and stream its answer to the room ──
        // chat:ai-start  { projectId, streamId, sources }
        // chat:ai-delta  { projectId, streamId, text }      (batched)
        // chat:message   { ...saved AI message, streamId }  replaces the stream
        // chat:ai-error  { projectId, streamId, message }
        const streamId = new Types.ObjectId().toString();
        const sendDeltas = batchDeltas((text) =>
          io.to(room).emit("chat:ai-delta", { projectId, streamId, text })
        );
        let sources: ChatSource[] = [];

        io.to(room).emit("chat:ai-thinking", { projectId, thinking: true });
        try {
          const history = await loadHistory(project._id, userMessage._id);
          const events = await streamProjectQuestion(
            project,
            content.replace(AI_PREFIX, ""),
            history
          );

          for await (const event of events) {
            if (event.type === "sources") {
              sources = event.sources.map((s) => ({
                path: s.path,
                startLine: s.start_line,
                endLine: s.end_line,
                score: s.score,
              }));
              io.to(room).emit("chat:ai-start", { projectId, streamId, sources });
            } else if (event.type === "delta") {
              sendDeltas.push(event.text);
            } else if (event.type === "done") {
              sendDeltas.flush();
              const aiMessage = await ChatMessage.create({
                project: project._id,
                sender: user.id, // the user who asked
                senderName: "AI Assistant",
                content: event.answer,
                type: "ai",
                metadata: { sources },
              });
              io.to(room).emit("chat:message", { ...aiMessage.toJSON(), streamId });
            } else if (event.type === "error") {
              sendDeltas.flush();
              io.to(room).emit("chat:ai-error", { projectId, streamId, message: event.message });
            }
          }
        } catch (error) {
          sendDeltas.flush();
          const message =
            error instanceof ApiError ? error.message : "The AI assistant could not answer.";
          console.error("AI chat answer failed:", error);
          io.to(room).emit("chat:ai-error", { projectId, streamId, message });
        } finally {
          sendDeltas.flush();
          io.to(room).emit("chat:ai-thinking", { projectId, thinking: false });
        }
      }
    );

    // ── Typing indicators ─────────────────────────────────
    socket.on("chat:typing", (projectId: unknown) => {
      if (typeof projectId !== "string" || !joined.has(projectId)) return;
      socket.to(roomName(projectId)).emit("chat:typing", { userId: user.id, userName: user.name });
    });

    socket.on("chat:stop-typing", (projectId: unknown) => {
      if (typeof projectId !== "string" || !joined.has(projectId)) return;
      socket
        .to(roomName(projectId))
        .emit("chat:stop-typing", { userId: user.id, userName: user.name });
    });

    // ── Disconnect ────────────────────────────────────────
    socket.on("disconnect", () => {
      for (const projectId of Array.from(joined)) leave(projectId);
    });
  });
}
