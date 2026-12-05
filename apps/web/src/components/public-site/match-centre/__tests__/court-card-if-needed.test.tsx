// W6 double elimination, app PR B, Task 11 fix round 1 (I1): the public match page of an "if needed" grand-final reset (first grand final unsettled: scheduled, nobody seated) said
// "SCHEDULED" over "Winner of Grand final / Loser of Grand final". The court card now reads "If needed" in their place (`header.ifNeeded`, `isIfNeededReset` - the one reader,
// pinned from the real builder in server/public-site/__tests__/if-needed-header.test.ts and from Postgres in if-needed-reset-readers-db.test.ts). Any time the organiser set stays
// (the status line, "Starts ..."); every other scheduled card keeps its "Scheduled" chip and its two sides.
//
// Sport-free by construction: the card reads the header's status, sides and marker, never a sport field - ONE header shape is enough. Words are the real dictionaries
// (en, es, fr, nl); attribute probes anchor on `="` (an omitted prop serialises as `"$undefined"`).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import fr from "@/dictionaries/fr/public.json";
import nl from "@/dictionaries/nl/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { MatchCentreHeader, type MatchCentreHeaderT } from "@/server/public-site/match-centre-schema";
import { CourtCard } from "../court-card";

const DICTS = { en, es, fr, nl } as unknown as Record<string, Dict>;
const dict = en as unknown as Dict;

const waiting = (name: string) => ({ entrantId: "", name, short: "", colour: null, badgeUrl: null, masked: false });
function header(over: Partial<MatchCentreHeaderT> = {}): MatchCentreHeaderT {
  return {
    live: false,
    status: "scheduled",
    sides: [waiting("Winner of Grand final"), waiting("Loser of Grand final")],
    scoreLines: [null, null],
    subLines: [null, null],
    battingIndex: null,
    statusLine: null,
    rateLine: null,
    phase: null,
    strength: null,
    pillNote: null,
    metaLine: "Double elimination · Grand final (reset)",
    updatedAt: "2026-11-10T12:00:00.000Z",
    ...over,
  };
}
const card = (h: MatchCentreHeaderT, d: Dict = dict) => renderToStaticMarkup(<CourtCard header={MatchCentreHeader.parse(h)} dict={d} />);

describe("W6 T11 fix round 1 (I1) - the match page's court card of an 'if needed' reset", () => {
  it("the marker survives the document's schema; a header without it reads as an ordinary scheduled match (absent, never false)", () => {
    expect(MatchCentreHeader.parse(header({ ifNeeded: true })).ifNeeded).toBe(true);
    expect(MatchCentreHeader.parse(header()).ifNeeded).toBeUndefined();
  });

  it("reads 'If needed' in place of the slot labels and of 'Scheduled', in every locale", () => {
    let checked = 0;
    for (const [locale, d] of Object.entries(DICTS)) {
      const html = card(header({ ifNeeded: true }), d);
      expect(html, locale).toContain('data-testid="mc-if-needed"');
      expect(html, locale).toContain(`>${t(d, "matchCentre.status.ifNeeded")}</p>`);
      expect(html, `${locale}: no Scheduled chip`).not.toContain('data-testid="mc-result-chip"');
      expect(html, `${locale}: the word 'Scheduled' is gone`).not.toContain(t(d, "matchCentre.status.scheduled"));
      expect(html, `${locale}: no slot label`).not.toContain("Winner of Grand final");
      expect(html, `${locale}: no slot label`).not.toContain("Loser of Grand final");
      expect(html, `${locale}: no score cells`).not.toContain('data-testid="mc-score-0"');
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });

  it("keeps the time the organiser set: the 'Starts ...' line is still drawn beside the word", () => {
    const html = card(header({ ifNeeded: true, statusLine: { key: "matchCentre.status.startsAt", params: { time: "Sat 14 Nov, 15:30" } } }));
    expect(html).toContain('data-testid="mc-if-needed"');
    expect(html).toContain('data-testid="mc-status-line"');
    expect(html).toContain(t(dict, "matchCentre.status.startsAt", { time: "Sat 14 Nov, 15:30" }));
  });

  it("the pair: the same scheduled header without the marker keeps the 'Scheduled' chip and both sides", () => {
    const html = card(header());
    expect(html).not.toContain('data-testid="mc-if-needed"');
    expect(html).toContain('data-testid="mc-result-chip"');
    expect(html).toContain(t(dict, "matchCentre.status.scheduled"));
    expect(html).toContain("Winner of Grand final");
    expect(html).toContain("Loser of Grand final");
  });
});
