import { createHash } from "crypto";

/**
 * SHA-256 (hex) of a file's text. The AI service compares these hashes with
 * the ones in its index to re-embed only files that changed, so this must
 * match ai-service/app/services/embedder.py:content_hash.
 */
export function contentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}
