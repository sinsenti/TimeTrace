// Calendar identity hues follow the current app's palette and seeded task-id hash.
// The palette is already loaded by the shared settings script; no legacy Calendar writer is loaded.
declare const THEME_PALETTES: Record<string, readonly string[]>;
export type CalendarColorPreferences = { theme: string; colorSeed: number };
export type TaskPaint = { background: string; ink: string };

const hexColor = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

export function taskHue(id: string, stored: string | null | undefined, palette: readonly string[], seed: number) {
  if (stored?.startsWith("#")) return hexColor.test(stored) ? stored : undefined;
  const identity = seed ? `${id}_${seed}` : id;
  let hash = 0;
  for (let i = 0; i < identity.length; i++) hash = (hash * 31 + identity.charCodeAt(i)) & 0x7fffffff;
  return palette[hash % palette.length];
}

export function taskInk(background: string) {
  const hex = background.slice(1);
  const rgb = hex.length === 3 ? [...hex].map(digit => digit.repeat(2)) : hex.match(/../g) ?? [];
  const channels = rgb.map(channel => {
    const value = Number.parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const lum = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  const white = 1.05 / (lum + 0.05);
  const slate = (lum + 0.05) / (0.0092 + 0.05); // #111827
  if (white >= slate) return "#ffffff";
  if (slate >= 4.5) return "#111827";
  return (lum + 0.05) / 0.05 >= white ? "#000000" : "#ffffff";
}

export function taskPaint(task: { id: string; color?: string | null }, prefs: CalendarColorPreferences): TaskPaint | undefined {
  const palette = Object.hasOwn(THEME_PALETTES, prefs.theme) ? THEME_PALETTES[prefs.theme] : THEME_PALETTES.midnight;
  const background = taskHue(task.id, task.color, palette, prefs.colorSeed);
  return background ? { background, ink: taskInk(background) } : undefined;
}
