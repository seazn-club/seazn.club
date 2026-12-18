import type { ToolDrawResult } from "@/lib/marketing/tool-draw-types";

export async function postToolDraw<T extends ToolDrawResult>(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch("/api/public/tools/draw", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  const data = (await res.json().catch(() => null)) as T | { error?: string } | null;
  if (!res.ok) {
    const msg = data && typeof data === "object" && "error" in data && typeof data.error === "string"
      ? data.error
      : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

export function buildPresetNames(defaults: readonly string[], count: number, prefix: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(defaults[i] ?? `${prefix} ${i + 1}`);
  }
  return out;
}
