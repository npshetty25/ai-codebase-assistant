import { Server as SocketIOServer, Socket } from "socket.io";
import { ChatMessage } from "../models";
import { verifyToken } from "../utils";
import { User } from "../models";

// Track active users in each room
const activeRooms = new Map<string, Set<string>>();

/**
 * Register all chat-related Socket.io events.
 * Designed for scalability — each feature area gets its own handler file.
 */
export function registerChatHandlers(io: SocketIOServer): void {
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

      // Attach user to socket data
      (socket as any).user = {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
      };

      next();
    } catch {
      next(new Error("Invalid or expired token."));
    }
  });

  // ─── Connection Handler ─────────────────────────────────
  io.on("connection", (socket: Socket) => {
    const user = (socket as any).user;
    console.log(`🔌 ${user.name} connected [${socket.id}]`);

    // ── Join a project chat room ──────────────────────────
    socket.on("chat:join", (projectId: string) => {
      const room = `project:${projectId}`;
      socket.join(room);

      // Track active user in room
      if (!activeRooms.has(room)) {
        activeRooms.set(room, new Set());
      }
      activeRooms.get(room)!.add(user.id);

      // Notify room
      socket.to(room).emit("chat:user-joined", {
        userId: user.id,
        userName: user.name,
        activeUsers: Array.from(activeRooms.get(room)!),
      });

      // Send active users list to the joining user
      socket.emit("chat:room-info", {
        projectId,
        activeUsers: Array.from(activeRooms.get(room)!),
      });

      console.log(`📂 ${user.name} joined ${room}`);
    });

    // ── Leave a project chat room ─────────────────────────
    socket.on("chat:leave", (projectId: string) => {
      const room = `project:${projectId}`;
      socket.leave(room);

      if (activeRooms.has(room)) {
        activeRooms.get(room)!.delete(user.id);
        if (activeRooms.get(room)!.size === 0) {
          activeRooms.delete(room);
        }
      }

      socket.to(room).emit("chat:user-left", {
        userId: user.id,
        userName: user.name,
      });

      console.log(`👋 ${user.name} left ${room}`);
    });

    // ── Send a message ────────────────────────────────────
    socket.on(
      "chat:message",
      async (data: {
        projectId: string;
        content: string;
        type?: "user" | "ai" | "system";
        metadata?: { codeSnippet?: string; language?: string; filePath?: string };
      }) => {
        try {
          const { projectId, content, type, metadata } = data;

          if (!content || !content.trim()) return;

          // Persist message to DB
          const message = await ChatMessage.create({
            project: projectId,
            sender: user.id,
            senderName: user.name,
            content: content.trim(),
            type: type || "user",
            metadata,
          });

          const room = `project:${projectId}`;

          // Broadcast to everyone in the room (including sender)
          io.to(room).emit("chat:message", {
            _id: message._id,
            project: projectId,
            sender: user.id,
            senderName: user.name,
            content: message.content,
            type: message.type,
            metadata: message.metadata,
            createdAt: message.createdAt,
          });
        } catch (error) {
          socket.emit("chat:error", {
            message: "Failed to send message.",
          });
        }
      }
    );

    // ── Typing indicator ──────────────────────────────────
    socket.on("chat:typing", (projectId: string) => {
      const room = `project:${projectId}`;
      socket.to(room).emit("chat:typing", {
        userId: user.id,
        userName: user.name,
      });
    });

    // ── Stop typing indicator ─────────────────────────────
    socket.on("chat:stop-typing", (projectId: string) => {
      const room = `project:${projectId}`;
      socket.to(room).emit("chat:stop-typing", {
        userId: user.id,
      });
    });

    // ── Disconnect ────────────────────────────────────────
    socket.on("disconnect", () => {
      // Clean up all rooms this user was in
      for (const [room, users] of activeRooms.entries()) {
        if (users.has(user.id)) {
          users.delete(user.id);
          socket.to(room).emit("chat:user-left", {
            userId: user.id,
            userName: user.name,
          });
          if (users.size === 0) {
            activeRooms.delete(room);
          }
        }
      }

      console.log(`❌ ${user.name} disconnected [${socket.id}]`);
    });
  });
}
