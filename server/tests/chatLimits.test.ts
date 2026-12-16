import { describe, it, expect, vi } from "vitest";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { interruptedAnswer } from "../src/sockets/chatHandler";
import { clipHistory, MAX_HISTORY_TURN_CHARS } from "../src/services/askService";
import { ChatMessage, MAX_AI_MESSAGE_CHARS, MAX_USER_MESSAGE_CHARS } from "../src/models";

describe("interruptedAnswer", () => {
  it("keeps the partial text and says why it stopped", () => {
    expect(interruptedAnswer("The login flow  ", "overloaded")).toBe(
      "The login flow\n\n*(The answer was interrupted: overloaded)*"
    );
  });

  it("never exceeds the stored message limit", () => {
    const text = interruptedAnswer("x".repeat(MAX_AI_MESSAGE_CHARS + 50), "timeout");
    expect(text.length).toBeLessThanOrEqual(MAX_AI_MESSAGE_CHARS);
    expect(text.endsWith("*(The answer was interrupted: timeout)*")).toBe(true);
  });
});

describe("clipHistory", () => {
  it("shortens only turns the AI service would reject", () => {
    const long = "y".repeat(MAX_HISTORY_TURN_CHARS + 1000);
    const [a, b] = clipHistory([
      { role: "user", content: "short" },
      { role: "assistant", content: long },
    ]);
    expect(a.content).toBe("short");
    expect(b.content.length).toBeLessThanOrEqual(MAX_HISTORY_TURN_CHARS);
    expect(b.content.endsWith("[…shortened]")).toBe(true);
    expect(b.role).toBe("assistant");
  });
});

describe("ChatMessage limits", () => {
  it("stores AI answers longer than a user message may be", async () => {
    expect(MAX_AI_MESSAGE_CHARS).toBeGreaterThan(MAX_USER_MESSAGE_CHARS);
    const ok = new ChatMessage({
      project: "507f1f77bcf86cd799439011",
      sender: "507f1f77bcf86cd799439012",
      senderName: "AI Assistant",
      type: "ai",
      content: "z".repeat(60000),
    });
    await expect(ok.validate()).resolves.toBeUndefined();
    ok.content = "z".repeat(MAX_AI_MESSAGE_CHARS + 1);
    await expect(ok.validate()).rejects.toThrow();
  });
});
