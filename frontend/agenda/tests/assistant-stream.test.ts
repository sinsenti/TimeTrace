import assert from "node:assert/strict";
import { test } from "node:test";
import { readAIEvents } from "../src/assistant/stream.ts";

test("assistant events survive arbitrary byte boundaries and preserve Unicode text", async () => {
  const bytes = new TextEncoder().encode('event: token\r\ndata: {"text":"hello å"}\r\n\r\nevent: message_end\ndata: {"id":"saved"}\n\n');
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  } });
  const events = [];
  for await (const event of readAIEvents(stream)) events.push(event);
  assert.deepEqual(events, [{ kind: "token", data: { text: "hello å" } }, { kind: "message_end", data: { id: "saved" } }]);
});

test("an incomplete terminal event does not become an acknowledgement", async () => {
  const bytes = new TextEncoder().encode('event: message_end\ndata: {"id":"partial"}');
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  const events = [];
  for await (const event of readAIEvents(stream)) events.push(event);
  assert.deepEqual(events, []);
});
