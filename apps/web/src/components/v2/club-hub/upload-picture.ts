import { ApiV1Error } from "@/lib/client-v1";

/** What a crest or a badge can be. */
export const PICTURE_TYPES = "image/png,image/jpeg,image/webp,image/svg+xml";

/** Sends a form with a picture in it. `apiV1` only sends JSON; a refusal is the same typed error. */
export async function uploadPicture(url: string, form: FormData): Promise<void> {
  const res = await fetch(url, { method: "POST", body: form });
  const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: { code?: string; message?: string; [k: string]: unknown } };
  if (res.ok && payload.ok !== false) return;
  const { code = "UNKNOWN", message, ...extra } = payload.error ?? {};
  throw new ApiV1Error(message ?? `Upload failed (${res.status})`, res.status, code, extra);
}
