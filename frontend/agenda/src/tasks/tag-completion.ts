const word = "\\p{L}\\p{N}_";
const tail = new RegExp(`#([${word}]*)$`, "u");
const head = new RegExp(`^[${word}]*`, "u");
const quickTag = new RegExp(`^#[${word}]+$`, "u");

export function taskTagCatalog(rows: readonly { tags?: string | null }[]) {
  return [...new Set(rows.flatMap(row => (row.tags ?? "").split(/\s+/).filter(tag => /^#\S+$/.test(tag))))].sort();
}

export function completeTaskTag(value: string, caret: number, tags: readonly string[], inTitle: boolean) {
  const left = value.slice(0, caret), right = value.slice(caret);
  const token = (inTitle ? left.match(tail) : left.match(/(?:^|\s)(#?[^\s#]+|#)$/))?.[inTitle ? 0 : 1];
  if (!token) return undefined;
  const start = caret - token.length;
  const end = caret + (right.match(inTitle ? head : /^\S*/)?.[0].length ?? 0);
  const prefix = token.replace(/^#/, "").toLowerCase();
  const used = new Set((value.slice(0, start) + " " + value.slice(end)).split(/\s+/).map(item => item.toLowerCase()));
  const options = tags.filter(tag => (!inTitle || quickTag.test(tag)) && !used.has(tag.toLowerCase()) &&
    tag.slice(1).toLowerCase().startsWith(prefix)).slice(0, 6);
  return { options, apply(tag: string) {
    const after = value.slice(end);
    const separator = !after || !/^\s/.test(after) ? " " : "";
    return { value: value.slice(0, start) + tag + separator + after, caret: start + tag.length + 1 };
  } };
}
