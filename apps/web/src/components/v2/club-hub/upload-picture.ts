import { ApiV1Error } from "@/lib/client-v1";
import type { MessageKey } from "@/lib/messages";

/** What a crest or a badge can be. */
export const PICTURE_TYPES = "image/png,image/jpeg,image/webp,image/svg+xml";

/** Sends a form with a picture in it. `apiV1` only sends JSON; a refusal is the same typed error, with `msg`'s words when the server gave
 *  none (a proxy's answer to a picture that is too large). */
export async function uploadPicture(url: string, form: FormData, msg: (key: MessageKey, vars?: Record<string, string | number>) => string): Promise<void> {
  const res = await fetch(url, { method: "POST", body: form });
  const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: { code?: string; message?: string; [k: string]: unknown } };
  if (res.ok && payload.ok !== false) return;
  const { code = "UNKNOWN", message, ...extra } = payload.error ?? {};
  throw new ApiV1Error(message ?? msg("clubs.team.uploadFailed", { status: res.status }), res.status, code, extra);
}
