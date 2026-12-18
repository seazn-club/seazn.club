import { TOOL_LIMITS } from "./tool-pages";

export const TOOL_HANDOFF_KEY = "seazn:tool-handoff:v1";
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_TITLE_LENGTH = 100;

export interface ToolHandoffDraft {
  eventTitle: string;
  entrants: string[];
  format: string;
  savedAt: number;
}

export function serializeToolHandoff(input: {
  eventTitle: string;
  entrants: readonly string[];
  format: string;
  now?: number;
}): string {
  const payload: ToolHandoffDraft = {
    eventTitle: input.eventTitle.trim().slice(0, MAX_TITLE_LENGTH),
    entrants: input.entrants
      .map((s) => s.trim().slice(0, TOOL_LIMITS.maxNameLength))
      .filter((s) => s.length > 0)
      .slice(0, TOOL_LIMITS.maxEntrants),
    format: input.format,
    savedAt: input.now ?? Date.now(),
  };
  return JSON.stringify(payload);
}

export function parseToolHandoff(raw: string | null, now = Date.now()): ToolHandoffDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ToolHandoffDraft>;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.savedAt !== "number" || now - parsed.savedAt > MAX_AGE_MS || parsed.savedAt > now + 60_000) {
      return null;
    }
    const entrants = Array.isArray(parsed.entrants)
      ? parsed.entrants
          .filter((x): x is string => typeof x === "string")
          .map((s) => s.trim().slice(0, TOOL_LIMITS.maxNameLength))
          .filter((s) => s.length > 0)
          .slice(0, TOOL_LIMITS.maxEntrants)
      : [];
    const eventTitle = typeof parsed.eventTitle === "string" ? parsed.eventTitle.trim().slice(0, MAX_TITLE_LENGTH) : "";
    const format = typeof parsed.format === "string" ? parsed.format : "";
    if (!eventTitle && entrants.length === 0) return null;
    return { eventTitle, entrants, format, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export function saveToolHandoff(input: { eventTitle: string; entrants: readonly string[]; format: string }): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(TOOL_HANDOFF_KEY, serializeToolHandoff(input));
  } catch {
    // Private-browsing / storage quota failures must never block navigation to /start.
  }
}

export function readToolHandoff(): ToolHandoffDraft | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    return parseToolHandoff(sessionStorage.getItem(TOOL_HANDOFF_KEY));
  } catch {
    return null;
  }
}

export function clearToolHandoff(): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.removeItem(TOOL_HANDOFF_KEY);
  } catch {
    // Ignore storage errors on clear.
  }
}
