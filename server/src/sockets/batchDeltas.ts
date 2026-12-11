/**
 * Collect small pieces of streamed text and send them at most once per
 * `intervalMs`, so a fast answer doesn't become hundreds of socket emits.
 * Call flush() before anything that must arrive after the text.
 */
export function batchDeltas(send: (text: string) => void, intervalMs = 50) {
  let buffer = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (buffer) {
      const text = buffer;
      buffer = "";
      send(text);
    }
  };

  return {
    push(text: string) {
      buffer += text;
      if (!timer) timer = setTimeout(flush, intervalMs);
    },
    flush,
  };
}
