import { Server as SocketIOServer, Socket } from "socket.io";
import { Types } from "mongoose";
import { ChatMessage, ChatSource, User, MAX_USER_MESSAGE_CHARS, MAX_AI_MESSAGE_CHARS } from "../models";
import { verifyToken, ApiError, tokenFromHeaders } from "../utils";
import { env } from "../config";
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

/** An AI answer being streamed into a room: what has been sent so far. */
interface LiveStream {
  streamId: string;
  sources: ChatSource[];
  content: string;
}

// room -> streamId -> answer in progress, so people who join mid-answer see all of it
const liveStreams = new Map<string, Map<string, LiveStream>>();

function startLiveStream(room: string, streamId: string): LiveStream {
  if (!liveStreams.has(room)) liveStreams.set(room, new Map());
  const stream: LiveStream = { streamId, sources: [], content: "" };
  liveStreams.get(room)!.set(streamId, stream);
  return stream;
}

function endLiveStream(room: string, streamId: string) {
  const streams = liveStreams.get(room);
  streams?.delete(streamId);
  if (streams?.size === 0) liveStreams.delete(room);
}

const roomStreams = (room: string) => Array.from(liveStreams.get(room)?.values() ?? []);

/** Text saved when an answer fails halfway: what was written, marked as cut off. */
export function interruptedAnswer(partial: string, reason: string): string {
  const note = `\n\n*(The answer was interrupted: ${reason})*`;
  return partial.slice(0, MAX_AI_MESSAGE_CHARS - note.length).trimEnd() + note;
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

const ALLOWED_ORIGINS = env.CLIENT_URL.split(",").map((o) => o.trim()).filter(Boolean);
export const allowedOrigin = (origin: string | undefined) =>
  Boolean(origin && ALLOWED_ORIGINS.includes(origin));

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
      // Explicit token (API clients), else the browser's auth cookie
      const explicit = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : "";
      const fromCookie = tokenFromHeaders({ cookie: socket.handshake.headers.cookie });
      const token = explicit || fromCookie?.token;
      if (!token) {
        return next(new Error("Authentication required."));
      }
      // Browsers attach cookies to WebSocket handshakes from any site and
      // CORS doesn't apply to them, so cookie logins must come from our client.
      if (!explicit && !allowedOrigin(socket.handshake.headers.origin)) {
        return next(new Error("Origin not allowed."));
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
        // Includes answers being written right now, so they show in full
        socket.emit("chat:room-info", {
          projectId: id,
          activeUsers: activeUsers(room),
          streams: roomStreams(room),
        });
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
        if (data.content.trim().length > MAX_USER_MESSAGE_CHARS) {
          return fail(`Messages can be at most ${MAX_USER_MESSAGE_CHARS} characters.`);
        }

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
        // If it fails after some text was written, that text is saved (marked
        // as interrupted) and sent as chat:message before chat:ai-error.
        const streamId = new Types.ObjectId().toString();
        const live = startLiveStream(room, streamId);
        const sendDeltas = batchDeltas((text) => {
          live.content += text; // only text the room has actually received
          io.to(room).emit("chat:ai-delta", { projectId, streamId, text });
        });
        let sources: ChatSource[] = [];
        let finished = false;

        const saveAnswer = async (content: string) => {
          const aiMessage = await ChatMessage.create({
            project: project._id,
            sender: user.id, // the user who asked
            senderName: "AI Assistant",
            content: content.slice(0, MAX_AI_MESSAGE_CHARS),
            type: "ai",
            metadata: { sources },
          });
          endLiveStream(room, streamId);
          io.to(room).emit("chat:message", { ...aiMessage.toJSON(), streamId });
        };

        const failAnswer = async (message: string) => {
          sendDeltas.flush();
          if (live.content.trim()) {
            try {
              await saveAnswer(interruptedAnswer(live.content, message));
            } catch (error) {
              console.error("Could not save interrupted AI answer:", error);
            }
          }
          io.to(room).emit("chat:ai-error", { projectId, streamId, message });
        };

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
              live.sources = sources;
              io.to(room).emit("chat:ai-start", { projectId, streamId, sources });
            } else if (event.type === "delta") {
              sendDeltas.push(event.text);
            } else if (event.type === "done") {
              sendDeltas.flush();
              finished = true; // the answer is complete, even if saving it fails below
              await saveAnswer(event.answer);
            } else if (event.type === "error") {
              finished = true;
              await failAnswer(event.message);
            }
          }
        } catch (error) {
          console.error("AI chat answer failed:", error);
          if (!finished) {
            finished = true;
            await failAnswer(
              error instanceof ApiError ? error.message : "The AI assistant could not answer."
            );
          } else {
            io.to(room).emit("chat:ai-error", { projectId, streamId, message: "The answer could not be saved." });
          }
        } finally {
          sendDeltas.flush();
          endLiveStream(room, streamId);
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
