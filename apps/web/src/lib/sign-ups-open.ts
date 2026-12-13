// Are a division's sign-ups still open, or still to open? It reads a clock, so it lives apart from the clock-free
// `open-entry-stages.ts`, which the matrix catalogue generator loads and which therefore may not read one
// (`tools/matrix/__tests__/committed-catalogue.test.ts`). Client-safe: no imports.

/** Whether a settings row leaves people able to sign up, now or later: enabled, and the closing date has not passed. A window
 *  that has not opened yet counts, so the organiser is told before the first sign-up, not after. */
export function signUpsStayOpen(
  settings: { enabled: boolean; opens_at?: string | Date | null; closes_at: string | Date | null },
  now: Date = new Date(),
): boolean {
  if (!settings.enabled) return false;
  return settings.closes_at === null || new Date(settings.closes_at).getTime() > now.getTime();
}
