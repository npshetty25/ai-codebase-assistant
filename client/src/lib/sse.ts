/**
 * Read a Server-Sent Events response body and yield each event's data,
 * parsed as JSON. Only `data:` fields are used; comments and other fields
 * are ignored. (EventSource can't be used: it only does GET without headers.)
 */
export async function* readSseJson<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const parseEvent = (block: string): T | undefined => {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    return data ? (JSON.parse(data) as T) : undefined;
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary: RegExpExecArray | null;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const event = parseEvent(block);
        if (event !== undefined) yield event;
      }
    }
    buffer += decoder.decode();
    const last = parseEvent(buffer);
    if (last !== undefined) yield last;
  } finally {
    reader.releaseLock();
  }
}
