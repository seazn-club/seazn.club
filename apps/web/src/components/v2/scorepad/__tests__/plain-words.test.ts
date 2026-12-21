// G9 #109 (owner, 2026-12-21: rename the system words in place, keep "Void", hide nothing): the pad's save status and
// the console's match-record strip read "1 QUEUED", "ALL SYNCED", "Ledger verified ✓" and "Download audit". The keys
// stay; their words are plain now ("1 waiting to send", "All saved", "Match record verified ✓", "Download match record"),
// and the refusals and Void titles that told a scorer to "check the ledger" say "the match record".
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import { queueStatusText } from "../v3/pad-host";
import type { MsgFn } from "@/lib/scoring-vocab";

/** Every key the pad's status line, the console's audit strip and the record-related refusals render. */
const KEYS = [
  "scorepad.queue.pending",
  "scorepad.queue.synced",
  "scorepad.queue.resyncing",
  "audit.verified",
  "audit.tampered",
  "audit.download",
  "audit.pro",
  "audit.proHint",
  "score.voidLastTitle",
  "score.voidBackStopped",
  "scorepad.refusal.undoMissing",
  "scorepad.refusal.queueStalled",
] as const;

const SYSTEM_WORDS = /\b(queued?|sync(ed|ing)?|ledger|audit)\b/i;

describe("the pad and the match record speak plain words (G9 #109)", () => {
  it("no English line a scorer reads says queued, synced, ledger or audit", () => {
    let checked = 0;
    for (const key of KEYS) {
      const value = (en as Record<string, string>)[key];
      expect(value, key).toBeTypeOf("string");
      expect(value, key).not.toMatch(SYSTEM_WORDS);
      checked++;
    }
    expect(checked).toBe(KEYS.length);
  });

  it("the status line, through the real precedence: '2 waiting to send', then 'All saved'", () => {
    const m = ((key: string, vars?: Record<string, string | number>) => t(en as unknown as Dict, key as never, vars)) as MsgFn;
    const base = { offline: false, resyncing: false, throttled: false, slow: false };
    expect(queueStatusText({ ...base, queueDepth: 2 }, m)).toBe("2 waiting to send");
    expect(queueStatusText({ ...base, queueDepth: 0 }, m)).toBe("All saved");
  });
});
