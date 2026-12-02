import type { components } from "../api.generated";
import { hostedSelectFields } from "./fields";
import { client } from "../reads";

export type HostedPreferences = components["schemas"]["WorkspacePreferences"];
export type HostedPreferencesRead = components["schemas"]["WorkspacePreferencesRead"];
let acknowledged: HostedPreferencesRead;
let browserSettings: typeof getUserSettings | undefined;

export function adoptHostedPreferences(saved: HostedPreferencesRead) {
  const values = saved.preferences;
  if (!Number.isSafeInteger(saved.revision) || saved.revision < 1 || !values ||
    Object.keys(values).length !== 9 || typeof values.autoScrollNow !== "boolean" ||
    typeof values.reportingTimezone !== "string" ||
    hostedSelectFields.some(([key, , options]) => !options.some(([choice]) => choice === values[key as keyof HostedPreferences]))) {
    throw new Error("Workspace Preferences response is incomplete or unsupported.");
  }
  new Intl.DateTimeFormat("en", { timeZone: values.reportingTimezone });
  acknowledged = saved;
  browserSettings ??= getUserSettings;
  // Consumers keep the established settings interface, but supported hosted values never come from storage.
  globalThis.getUserSettings = () => ({ ...browserSettings!(), ...acknowledged.preferences });
  applyAppearance();
}

export function savedHostedPreferences() { return acknowledged; }

export async function loadHostedPreferences() {
  const { data: capabilities } = await client.GET("/api/workspace/capabilities", { cache: "no-store" });
  if (!capabilities || capabilities.preferences !== true || capabilities.google !== false ||
    capabilities.assistant !== false || capabilities.sql !== false || capabilities.daemon !== false) {
    throw new Error("Supported workspace capabilities could not be confirmed.");
  }
  const { data } = await client.GET("/api/workspace/preferences", { cache: "no-store" });
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 1 || !data.preferences) {
    throw new Error("Workspace Preferences could not be loaded.");
  }
  adoptHostedPreferences(data);
}
