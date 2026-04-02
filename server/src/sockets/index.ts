import { Server as SocketIOServer } from "socket.io";
import { registerChatHandlers } from "./chatHandler";

/**
 * Central socket initializer.
 * Register all handler modules here.
 * Easy to extend with new domains (e.g., AI streaming, collaboration).
 */
export function initializeSockets(io: SocketIOServer): void {
  registerChatHandlers(io);

  // Future handlers:
  // registerAIStreamHandlers(io);
  // registerCollaborationHandlers(io);

  console.log("🔌 Socket.io handlers registered.");
}
