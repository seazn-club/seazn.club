// W6 double elimination, app PR B, Task 11 fix round 1 (I1): an "if needed" grand-final reset (its first grand final unsettled: scheduled, no outcome, nobody seated) used to read on
// the competition hub as an ordinary upcoming match - "Winner of Grand final v Loser of Grand final", "Time TBD", and "0/1" on the Knockout rail chip. It now reads "If needed" on
// both (the hub card and the rail chip), keeps any time and court the organiser set (RB6-G8), and stays an UPCOMING match: the Matches tab's "Upcoming" counts it, marked
// (the decision, pinned below - a scheduled slot a spectator may need, not a hidden one).
//
// The marker is `header.ifNeeded` (`isIfNeededReset`, lib/reset-row.ts - the one reader, pinned in reset-form-of.test.ts and, from the real producer, in
// server/public-site/__tests__/if-needed-reset-readers-db.test.ts). THIS file is the consumer half: given a hub document that carries it, what the card and the chip draw.
//
// Sport-free by construction: the marker and both renderers read stored columns / the marker alone, never a sport field - so ONE sport (cricket, hub-fixtures' default) is enough.
// Words are the real dictionaries (en, es, fr, nl), never a typed copy; attribute probes anchor on `="` (an omitted prop serialises as `"$undefined"`).
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("../use-tab-param", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../use-tab-param")>()),
  useSearchParam: () => null,
}));

import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import fr from "@/dictionaries/fr/public.json";
import nl from "@/dictionaries/nl/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { hubBucketTotals } from "@/lib/hub-round-paging";
import { CompetitionHubDoc, HubMatch, type HubMatchT } from "@/server/public-site/competition-hub-schema";
import { MatchCard } from "../matches-hub/match-card";
import { MatchesTab } from "../matches-hub/matches-tab";
import { KnockoutTab } from "../matches-hub/knockout-tab";
import { hubDoc, knockoutView, koRound, koSide, m } from "./hub-fixtures";

const NOW = Date.parse("2026-09-05T12:00:00.000Z");
const DICTS = { en, es, fr, nl } as unknown as Record<string, Dict>;
const dict = en as unknown as Dict;
const WORD = (d: Dict) => t(d, "matchCentre.status.ifNeeded");
const SLOT_HOME = "Winner of Grand final";
const SLOT_AWAY = "Loser of Grand final";

/** The reset card as the hub builder emits it for an "if needed" reset: two waiting sides (slot sentences), `scheduled`, the marker. */
function resetCard(over: Partial<HubMatchT> = {}, headerOver: Partial<HubMatchT["header"]> = {}): HubMatchT {
  return m("reset", "upcoming", null, "premier", {
    stageName: "Finals",
    roundLabel: "Grand final (reset)",
    ...over,
    header: { sides: [koSide(SLOT_HOME, null), koSide(SLOT_AWAY, null)], ifNeeded: true, ...headerOver },
  });
}
/** The same line with the marker dropped: what the product printed before this round, and what every other upcoming match still is. */
const ordinary = (over: Partial<HubMatchT> = {}): HubMatchT => resetCard(over, { ifNeeded: undefined });

const card = (match: HubMatchT, d: Dict = dict, locale = "en") =>
  renderToStaticMarkup(<MatchCard match={HubMatch.parse(match)} dict={d} locale={locale} now={NOW} />);
const statusSlot = (html: string) => /<span class="ml-auto shrink-0">(.*?)<\/span><\/div>/.exec(html)?.[1]?.replace(/<[^>]+>/g, "") ?? null;

describe("W6 T11 fix round 1 (I1) - the hub card of an 'if needed' reset", () => {
  it("the marker survives the cached document's schema (producer -> cache -> card); a document without it reads as an ordinary match", () => {
    expect(HubMatch.parse(resetCard()).header.ifNeeded).toBe(true);
    expect(HubMatch.parse(ordinary()).header.ifNeeded, "absent, never false").toBeUndefined();
  });

  it("reads 'If needed' where the two slot labels were, in every locale - never 'Winner of Grand final'", () => {
    let checked = 0;
    for (const [locale, d] of Object.entries(DICTS)) {
      const html = card(resetCard(), d, locale);
      expect(html, locale).toContain('data-testid="mh-match-if-needed"');
      expect(html, locale).toContain(`>${WORD(d)}</span>`);
      expect(html, `${locale}: no side rows`).not.toContain('data-testid="mh-match-side-0"');
      expect(html, `${locale}: no slot label`).not.toContain(SLOT_HOME);
      expect(html, `${locale}: no slot label`).not.toContain(SLOT_AWAY);
      expect(WORD(d).length, locale).toBeGreaterThan(0);
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
    // The four words differ from English where the language does (a copy of English in es/fr/nl would pass the loop above).
    expect(new Set(Object.values(DICTS).map(WORD)).size, "four distinct words").toBe(4);
  });

  it("the card's accessible name names the round and says 'if needed', not the two slot labels", () => {
    const html = card(resetCard());
    expect(html).toContain(`aria-label="${t(dict, "matchesHub.card.ifNeeded", { round: "Grand final (reset)" })}"`);
    expect(html).not.toContain(`aria-label="${SLOT_HOME}`);
  });

  it("keeps the time and the court the organiser set; with none it keeps 'Time TBD' - neither hides the marker", () => {
    const timed = card(resetCard({ scheduledAt: "2026-09-05T15:30:00.000Z", venueName: "Riverside Oval", courtName: "Court 3" }));
    expect(statusSlot(timed), "the time slot reads the time").toContain("16:30"); // Europe/London, BST
    expect(timed).toContain("Riverside Oval · Court 3");
    expect(timed).toContain('data-testid="mh-match-if-needed"');
    const untimed = card(resetCard({ scheduledAt: null }));
    expect(statusSlot(untimed)).toBe(t(dict, "matchesHub.timeTbd"));
    expect(untimed).toContain('data-testid="mh-match-if-needed"');
  });

  it("the pair: the SAME line without the marker is the ordinary card (two side rows, slot labels) - the marker alone decides", () => {
    const html = card(ordinary());
    expect(html).not.toContain('data-testid="mh-match-if-needed"');
    expect(html).toContain('data-testid="mh-match-side-0"');
    expect(html).toContain(SLOT_HOME);
    expect(html).toContain(SLOT_AWAY);
  });

  it("with a time it stays an UPCOMING match: the Matches tab's 'Upcoming' counts it, beside an ordinary upcoming one (the decision: counted, marked)", () => {
    const doc = hubDoc({
      matches: [resetCard({ scheduledAt: "2026-09-05T19:00:00.000Z" }), m("other", "upcoming", "2026-09-05T18:00:00.000Z", "premier", { stageName: "Finals" })],
    });
    expect(hubBucketTotals(doc).upcoming, "both upcoming matches are counted").toBe(2);
    const html = renderToStaticMarkup(<MatchesTab doc={doc} dict={dict} locale="en" now={NOW} />);
    expect(html, "premise: the Matches tab draws the reset's card").toContain('data-testid="mh-match-if-needed"');
    expect(html).toContain('data-testid="mh-match-other"');
  });

  // #142 (owner 2026-12-13): no time and nobody known to play it, so Upcoming does not list it either.
  it("with no time it is neither counted nor listed under 'Upcoming'", () => {
    const doc = hubDoc({
      matches: [resetCard(), m("other", "upcoming", "2026-09-05T18:00:00.000Z", "premier", { stageName: "Finals" })],
    });
    expect(hubBucketTotals(doc).upcoming).toBe(1);
    const html = renderToStaticMarkup(<MatchesTab doc={doc} dict={dict} locale="en" now={NOW} />);
    expect(html).not.toContain('data-testid="mh-match-if-needed"');
    expect(html).toContain('data-testid="mh-match-other"');
  });
});

describe("W6 T11 fix round 1 (I1) - the Knockout rail chip of an 'if needed' reset", () => {
  const rail = (reset: HubMatchT) => {
    const matches = [
      m("gf1", "completed", "2026-09-05T10:00:00.000Z", "premier", { stageName: "Finals", roundLabel: "Grand final", winnerIndex: 0 }),
      reset,
    ];
    return CompetitionHubDoc.parse(
      hubDoc({
        matches,
        knockouts: [
          knockoutView("finals", "premier", [koRound("GF-1", "Grand final", ["gf1"], "GF"), koRound("GF-2", "Grand final (reset)", ["reset"], "GF")], { kind: "double_elim", drawable: false }),
        ],
      }),
    );
  };
  const chips = (html: string) => [...html.matchAll(/data-testid="(mh-knockout-round-[^"]+)"/g)].map((x) => x[1]!);

  it("the reset's chip reads 'If needed' instead of '0/1'; its neighbour keeps its count", () => {
    const html = renderToStaticMarkup(<KnockoutTab doc={rail(resetCard())} dict={dict} locale="en" now={NOW} />);
    expect(chips(html).length, "premise: both rounds have a chip").toBe(2);
    expect(html).toContain('data-testid="knockout-round-if-needed"');
    expect((html.match(/data-testid="knockout-round-if-needed"/g) ?? []).length, "exactly one chip carries it").toBe(1);
    expect(html).toContain(`>${WORD(dict)}</span>`);
    expect(html, "the grand final's own count stays").toContain(">1/1<");
    expect(html, "the reset is no longer '0/1'").not.toContain(">0/1<");
  });

  it("the same rail without the marker keeps '0/1' (the marker alone decides)", () => {
    const html = renderToStaticMarkup(<KnockoutTab doc={rail(ordinary())} dict={dict} locale="en" now={NOW} />);
    expect(html).not.toContain('data-testid="knockout-round-if-needed"');
    expect(html).toContain(">0/1<");
  });

  it("every locale's chip carries its own word", () => {
    let checked = 0;
    for (const [locale, d] of Object.entries(DICTS)) {
      const html = renderToStaticMarkup(<KnockoutTab doc={rail(resetCard())} dict={d} locale={locale as "en" | "es"} now={NOW} />);
      expect(html, locale).toContain(`>${WORD(d)}</span>`);
      checked++;
    }
    expect(checked).toBe(4);
  });
});
