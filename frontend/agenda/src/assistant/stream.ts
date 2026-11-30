export type StreamEvent = { kind: string; data: Record<string, unknown> };

// The daemon emits LF-delimited SSE with JSON data. Buffer between network reads: neither a
// record nor a multibyte character is guaranteed to arrive in one chunk.
export async function* readAIEvents(stream: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      if (pending.length > 4_000_000) throw Error("AI stream record too large.");
      let separator: RegExpExecArray | null;
      while ((separator = /\r?\n\r?\n/.exec(pending))) {
        const lines = pending.slice(0, separator.index).split(/\r?\n/);
        pending = pending.slice(separator.index + separator[0].length);
        const kind = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
        const text = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (!kind || !text) continue;
        const data: unknown = JSON.parse(text);
        if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Invalid AI stream record.");
        yield { kind, data: data as Record<string, unknown> };
      }
    }
  } finally { reader.releaseLock(); }
}
