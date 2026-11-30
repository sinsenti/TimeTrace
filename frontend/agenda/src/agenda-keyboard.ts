export type TimerShortcuts = { select(index: number): void; toggle(): void; stop(): void };
export type LauncherShortcuts = { search(): void; start(): void };

const chords = { KeyP: "toggle", KeyS: "stop", KeyF: "search", Enter: "start" } as const;
const editors = "input, textarea, select, [role='textbox']";

function dialogOwnsKeyboard(doc: Document) {
  return Boolean(doc.querySelector("dialog[open]")) ||
    Array.from(doc.querySelectorAll("[role='dialog'], [role='alertdialog']")).some(dialog => dialog.getClientRects().length);
}

/** Bind only from the Agenda preview, forwarding intent to the visible controls' owners. */
export function bindAgendaShortcuts(doc: Document, actions: TimerShortcuts & LauncherShortcuts) {
  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
    if (event.composedPath().some(target => {
      const node = target as HTMLElement;
      return node.isContentEditable || node.matches?.(editors);
    }) || dialogOwnsKeyboard(doc)) return;
    const digit = /^Digit([1-9])$/.exec(event.code);
    const action = Object.hasOwn(chords, event.code) ? chords[event.code as keyof typeof chords] : undefined;
    if (!digit && !action) return;
    event.preventDefault();
    if (event.repeat) return;
    if (digit) actions.select(Number(digit[1]) - 1);
    else if (action) actions[action]();
  }
  doc.addEventListener("keydown", keydown);
  return () => doc.removeEventListener("keydown", keydown);
}

/** The search owns choice keys, including Escape dismissal instead of the browser's native clear. */
export function handleTaskSearchKey(doc: Document, launcher: { key(event: KeyboardEvent): boolean | Promise<boolean> },
  event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
    dialogOwnsKeyboard(doc) || !["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(event.key)) return;
  if (event.repeat) {
    event.preventDefault();
    return;
  }
  const handled = launcher.key(event);
  if (handled !== false) event.preventDefault();
  return handled;
}

export function preventRepeatedButtonActivation(event: Pick<KeyboardEvent, "repeat" | "isComposing" | "key" | "preventDefault">) {
  if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing)) event.preventDefault();
}
