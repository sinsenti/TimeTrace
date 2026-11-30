import type { components } from "../api.generated";
export type AI = components["schemas"];

// Keep provider and prompt data out of diagnostics. HTTP failures do not print response bodies.
export class AIRequestError extends Error {
  constructor(public status: number) { super(`AI request failed (${status}).`); }
}
export async function aiData<T>(request: Promise<{ data?: T; response: Response }>): Promise<T> {
  const { data, response } = await request;
  if (!response.ok || data === undefined) throw new AIRequestError(response.status);
  return data;
}
