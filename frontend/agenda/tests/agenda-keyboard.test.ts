import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { bindAgendaShortcuts, handleTaskSearchKey } from "../src/agenda-keyboard.ts";

const { createTaskLauncher } = createRequire(import.meta.url)(
  "../../../src/timetrace/interfaces/api/static/js/task_launcher.js",
);

function keyboard() {
  let dialog: "none" | "hidden" | "visible" | "native" = "none";
  const doc = Object.assign(new EventTarget(), {
    querySelector: () => dialog === "native" ? {} : null,
    querySelectorAll: () => dialog === "visible" || dialog === "hidden" ?
      [{ getClientRects: () => dialog === "visible" ? [{}] : [] }] : [],
    activeElement: null,
  }) as unknown as Document;
  const send = (code: string, { alreadyHandled = false, ...options }: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), {
      code, altKey: true, shiftKey: true, composedPath: () => [], ...options,
    });
    if (alreadyHandled) event.preventDefault();
    doc.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { doc, send, setDialog: (value: typeof dialog) => { dialog = value; } };
}

test("preview chords route only to their existing explicit actions until the page unbinds", () => {
  const { doc, send } = keyboard();
  const calls: unknown[] = [];
  const unbind = bindAgendaShortcuts(doc, {
    select: index => calls.push(index), toggle: () => calls.push("toggle"), stop: () => calls.push("stop"),
    search: () => calls.push("search"), start: () => calls.push("start"),
  });
  for (const code of ["Digit1", "Digit9", "KeyP", "KeyS", "KeyF", "Enter"]) assert.equal(send(code), true);
  for (const code of ["Digit0", "Numpad1", "KeyR"]) assert.equal(send(code), false);
  unbind();
  assert.equal(send("KeyP"), false);
  assert.deepEqual(calls, [0, 8, "toggle", "stop", "search", "start"]);
});

test("editor ancestry, visible dialogs and other keyboard owners fence the preview chords", () => {
  const { doc, send, setDialog } = keyboard();
  let writes = 0;
  bindAgendaShortcuts(doc, {
    select: () => {}, toggle: () => writes++, stop: () => writes++, search: () => {}, start: () => writes++,
  });
  for (const options of [
    { isComposing: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: false },
    { alreadyHandled: true }, { composedPath: () => [{ isContentEditable: true }] },
    { composedPath: () => [{ matches: (selector: string) => selector.includes("textarea") }] },
    { composedPath: () => [{ matches: (selector: string) => selector.includes("[role='textbox']") }] },
  ]) send("Enter", options);
  setDialog("visible"); send("KeyP");
  setDialog("native"); send("KeyS");
  setDialog("hidden");
  assert.equal(send("Enter", { repeat: true }), true, "do not fall through to a focused button's native activation");
  assert.equal(writes, 0);
  send("KeyP");
  assert.equal(writes, 1, "a hidden dialog is not a keyboard owner");
});

test("Task to time Enter starts the shared choice; a close match needs an arrow or explicit selection first", async () => {
  const { doc, setDialog } = keyboard();
  const writes: unknown[] = [];
  const launcher = createTaskLauncher({
    api: { get: async (url: string) => ({ suggestions: url.includes("q=raed") ?
      [{ id: "r", title: "Read", match_kind: "fuzzy" }] : [
        { id: "r", title: "Read", match_kind: "exact" },
        { id: "b", title: "Read book", match_kind: "prefix" },
      ] }) },
    startTask: async (payload: unknown) => { writes.push(payload); return true; },
  });
  const send = async (key: string, options = {}) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key, ...options });
    await handleTaskSearchKey(doc, launcher, event as unknown as KeyboardEvent);
    return event.defaultPrevented;
  };
  await launcher.refresh();
  await send("Enter");
  assert.equal(writes.length, 0, "reading the initial suggestions does not open a choice");
  await launcher.input("raed");
  await send("Enter");
  assert.equal(writes.length, 0);
  await send("ArrowDown");
  assert.equal(await send("Tab"), false, "Tab only moves native focus");
  await send("Enter", { repeat: true });
  await send("Enter", { isComposing: true });
  await send("Enter", { altKey: true, shiftKey: true });
  setDialog("native"); await send("Enter"); setDialog("none");
  assert.equal(writes.length, 0);
  await send("Enter");
  await launcher.input("read");
  await send("Enter");
  await send("ArrowDown");
  await send("Enter");
  assert.deepEqual(writes, [{ task_id: "r" }, { task_id: "r" }, { task_id: "b" }]);
});

test("Task to time Escape preserves the query and disarms both Enter paths until a new choice", async () => {
  const { doc, setDialog } = keyboard();
  const writes: unknown[] = [];
  const launcher = createTaskLauncher({
    api: { get: async (url: string) => ({ suggestions: url.includes("q=Read") ?
      [{ id: "r", title: "Read", match_kind: "exact" }] :
      [{ id: "b", title: "Default replacement", match_kind: "default" }] }) },
    startTask: async (payload: unknown) => { writes.push(payload); return true; },
  });
  const send = async (key: string, options = {}) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key, ...options });
    await handleTaskSearchKey(doc, launcher, event as unknown as KeyboardEvent);
    return event.defaultPrevented;
  };
  await launcher.input("Read");
  setDialog("native");
  assert.equal(await send("Escape"), false, "leave Escape to the open dialog");
  setDialog("none");
  assert.equal(await send("Escape", { isComposing: true }), false, "leave Escape to the IME");
  assert.equal(launcher.snapshot().open, true);
  assert.equal(await send("Escape"), true, "prevent the search input's native clear");
  assert.equal(await send("Escape", { repeat: true }), true, "holding Escape cannot clear the dismissed search");
  assert.equal(launcher.snapshot().query, "Read");
  assert.equal(launcher.snapshot().open, false);
  await send("Enter");
  await launcher.start(); // Same shared path as the outside Alt+Shift+Enter chord.
  assert.deepEqual(writes, []);
  await send("ArrowDown");
  await send("Enter");
  assert.deepEqual(writes, [{ task_id: "r" }]);
});
