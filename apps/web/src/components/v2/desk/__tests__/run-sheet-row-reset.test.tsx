// W6 app PR B, Task 11 (X-DE-11, R24 picks 3 and 4): the grand-final reset's three readable stored forms on the organiser's lists (`lib/reset-row.ts`).
// The unneeded reset (PR A's stored void line, `not_owed`) reads "Not needed" instead of the draw-dead line's "No match"; the unsettled one (`if_needed`) reads
// "If needed" instead of "Awaiting draw"; an owed one is an ordinary match. The reset is told by its `ext_key` (never by `conditional`), and a reset row no form
// can read keeps its plain status. Node env (AGENTS.md class 2): read off the real `RunSheetRow` / `RunSheet` markup, in the real dictionaries.
// Expected words are typed here from the rulebook (the owner's picks), not read back from the code under test.
// Sport-free by construction (M6): the reset's forms are told by stored columns (ext_key, status, outcome, the two seats) that no sport's rule reads, and nothing in this renderer / builder reads a sport field to decide them, so ONE sport (or none) is the whole input space - the hub and match-page builders, which do take a sport, sweep the registry in server/public-site/__tests__/if-needed-header.test.ts.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import { RunSheetRow } from "@/components/v2/desk/run-sheet-row";
import { RunSheet } from "@/components/v2/desk/run-sheet";
import { buildRunSheet, type RunSheetFixture } from "@/lib/run-sheet-groups";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(""),
}));

const DICTS: Record<Locale, Dict> = { en: enUi, fr: frUi, es: esUi, nl: nlUi };
/** The owner's two words, per locale (R24 S3/S4), typed from the pick: "Not needed" on a reset nobody owes, "If needed" on one that may still be owed. */
const NOT_NEEDED: Record<Locale, string> = { en: "Not needed", es: "No hace falta", fr: "Non nécessaire", nl: "Niet nodig" };
const IF_NEEDED: Record<Locale, string> = { en: "If needed", es: "Si hace falta", fr: "Si nécessaire", nl: "Indien nodig" };
const TZ = "UTC";
const NOW_MS = Date.UTC(2026, 8, 5, 12, 0, 0);
const BYE_LABEL = { key: "bracket.slot.bye", params: {} };
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

function fx(no: number, o: Partial<RunSheetFixture> = {}): RunSheetFixture {
  return {
    id: `f${no}`, stage_id: "s1", fixture_no: no, round_no: 1, seq_in_round: no, scheduled_at: null, status: "scheduled", court_name: null, court_id: null,
    venue_name: null, officials: [], outcome: null, home_entrant_id: "e1", away_entrant_id: "e2", home_slot_label: null, away_slot_label: null, lane: null,
    is_final: false, third_place: false, conditional: false, ext_key: null, ...o,
  };
}
/** The reset line in its stored forms (`lib/reset-row.ts`): `gf-reset` is the key `settleReset` tells it by; `conditional` is deliberately false on every one. */
const reset = (no: number, o: Partial<RunSheetFixture> = {}) =>
  fx(no, { round_no: 9, lane: "GF", is_final: true, ext_key: "gf-reset", conditional: false, ...o });
const IF_NEEDED_ROW = (no = 9) => reset(no, { status: "scheduled", outcome: null, home_entrant_id: null, away_entrant_id: null });
const OWED_ROW = (no = 9) => reset(no, { status: "scheduled", outcome: null, home_entrant_id: "e1", away_entrant_id: "e2" });
const NOT_OWED_ROW = (no = 9) => reset(no, { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null });
/** A void line that is NOT the reset: a draw-dead losers' line, and a `conditional` line with another key. */
const voidShape = { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null, home_slot_label: BYE_LABEL, away_slot_label: BYE_LABEL } as const;

function row(f: RunSheetFixture, locale: Locale = "en", canEdit = true): string {
  return renderToStaticMarkup(
    <DictProvider dict={DICTS[locale]} locale={locale}>
      <RunSheetRow stageKind="league" fixture={f} awaitsSettle={false} href="/f/1" tz={TZ} orgTz={TZ} nowMs={NOW_MS} canEdit={canEdit} entrantNames={{ e1: "Alpha", e2: "Bravo" }} />
    </DictProvider>,
  );
}
const stages = [{ id: "s1", seq: 1, kind: "double_elim", name: "DE" }];
function sheet(fixtures: RunSheetFixture[], locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <DictProvider dict={DICTS[locale]} locale={locale}>
      <RunSheet
        blocks={buildRunSheet({ fixtures, stages, tz: TZ, nowMs: NOW_MS })} stages={stages} tz={TZ} orgTz={TZ} nowMs={NOW_MS} matchMinutes={60}
        entrantNames={{ e1: "Alpha", e2: "Bravo" }} canEdit hrefFor={(f) => `/f/${f.fixture_no}`} filter="all" onFilter={() => {}} stageId="s1" embedded
      />
    </DictProvider>,
  );
}
const bars = (html: string): string[] =>
  [...html.matchAll(/<header[^>]*data-testid="run-sheet-round-bar"[^>]*>([\s\S]*?)<\/header>/g)].map((m) => text(m[1]!).replace(/\s+·/g, " ·"));

describe("X-DE-11 an unneeded reset is listed as \"Not needed\", never as a match to play", () => {
  it("X-DE-11 reads \"Not needed\" in every locale, with no action, no link, no strike and neither the draw-dead sentence nor the abandoned word", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const dict = DICTS[locale] as Record<string, string>;
      expect(dict["fixture.status.notNeeded"], `${locale}: the dictionary carries the owner's word`).toBe(NOT_NEEDED[locale]);
      const html = row(NOT_OWED_ROW(), locale);
      expect(html, `${locale}: still the muted void row (the e2e finds a row by it)`).toContain('data-testid="run-sheet-void"');
      expect(html, `${locale}: carries its fixture number`).toContain('data-fixture-no="9"');
      expect(text(html), `${locale}: the word`).toContain(NOT_NEEDED[locale]);
      // differential: today the row read the draw-dead line's sentence - a reset nobody owes is not "no match: both places are empty in the draw"
      expect(text(html), `${locale}: not the draw-dead sentence`).not.toContain(dict["schedule.voidLine"]);
      expect(html, `${locale}: no result / call / score action`).toContain('data-row-action="none"');
      expect(html, `${locale}: no result action`).not.toContain('data-row-action="result"');
      expect(html, `${locale}: no link`).not.toContain("<a ");
      expect(html, `${locale}: no control at all`).not.toContain("<button");
      expect(html, `${locale}: no strike-through`).not.toContain("line-through");
      expect(text(html), `${locale}: no abandoned status word`).not.toContain(dict["schedule.fstatus.abandoned"]!);
      checked++;
    }
    expect(checked, "anti-vacuity: every locale").toBe(LOCALES.length);
    expect(checked).toBe(4);
  });

  it("X-DE-11 a reset written before the `conditional` column (conditional = false) is told by its key all the same - and `conditional` on another line makes no reset", () => {
    expect(text(row(NOT_OWED_ROW())), "legacy reset").toContain("Not needed");
    // the negative's positive pair: the same void shape on a line that only CARRIES `conditional`, a draw-dead losers' line and GF1 read the draw-dead sentence
    const others: [string, RunSheetFixture][] = [
      ["a conditional line with another key", fx(9, { ...voidShape, ext_key: "lb-r0-i0", conditional: true })],
      ["a draw-dead losers' line", fx(9, { ...voidShape, ext_key: "lb-r0-i0", round_no: 5 })],
      ["GF1 itself", fx(9, { ...voidShape, ext_key: "gf", round_no: 9 })],
      ["a line with no key", fx(9, { ...voidShape, ext_key: null })],
    ];
    let checked = 0;
    for (const [name, f] of others) {
      const t = text(row(f));
      expect(t, name).toContain("No match: both places are empty in the draw");
      expect(t, name).not.toContain("Not needed");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(4);
  });
});

describe("X-DE-11 the three readable forms on both lists", () => {
  it("X-DE-11 a reset \"if needed\" reads \"If needed\" - not \"Awaiting draw\" - and keeps its time control (RB6-G8)", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const dict = DICTS[locale] as Record<string, string>;
      expect(dict["fixture.status.ifNeeded"], `${locale}: the dictionary carries the owner's word`).toBe(IF_NEEDED[locale]);
      const html = row(IF_NEEDED_ROW(), locale);
      expect(html, `${locale}: not the void row`).not.toContain('data-testid="run-sheet-void"');
      expect(text(html), `${locale}: the word`).toContain(IF_NEEDED[locale]);
      // differential: today the sub-line read "Awaiting draw" - a prompt to draw a match nobody draws
      expect(text(html), `${locale}: not awaiting a draw`).not.toContain(dict["runsheet.sub.awaitingDraw"]!);
      expect(text(html), `${locale}: not "Not needed"`).not.toContain(NOT_NEEDED[locale]);
      expect(html, `${locale}: it may still be timed and given a court`).toContain('data-row-action="set_time"');
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("X-DE-11 an owed reset is an ordinary match: both names, its actions, neither word", () => {
    for (const locale of LOCALES) {
      const html = row(OWED_ROW(), locale);
      expect(html, locale).not.toContain('data-testid="run-sheet-void"');
      expect(text(html), `${locale}: both finalists are named`).toContain("Alpha");
      expect(text(html), `${locale}: both finalists are named`).toContain("Bravo");
      expect(text(html), `${locale}: not "If needed"`).not.toContain(IF_NEEDED[locale]);
      expect(text(html), `${locale}: not "Not needed"`).not.toContain(NOT_NEEDED[locale]);
    }
  });

  it("X-DE-11 the same three forms on the run sheet itself (RunSheet, the division page's list): one word each, 3 forms", () => {
    const cases: [string, RunSheetFixture, string | null, string | null][] = [
      ["not_owed", NOT_OWED_ROW(), "Not needed", "If needed"],
      ["if_needed", IF_NEEDED_ROW(), "If needed", "Not needed"],
      ["owed", OWED_ROW(), null, null],
    ];
    let checked = 0;
    for (const [name, f, has, hasNot] of cases) {
      const t = text(sheet([f]));
      if (has !== null) expect(t, `${name}: the word`).toContain(has);
      if (hasNot !== null) expect(t, `${name}: not the other word`).not.toContain(hasNot);
      if (has === null) {
        expect(t, `${name}: ordinary, names shown`).toContain("Alpha");
        expect(t, `${name}: neither word`).not.toMatch(/Not needed|If needed/);
      }
      checked++;
    }
    expect(checked, "anti-vacuity: three forms").toBe(3);
  });
});

describe("X-DE-11 the round bar over a reset", () => {
  it("X-DE-11 a round holding only the unneeded reset says \"Not needed\" (not \"No match\"); a draw-dead line's round still says \"No match\"", () => {
    const only = bars(sheet([NOT_OWED_ROW(1)]));
    expect(only.length, "one bar").toBe(1);
    expect(only[0]!.split(" · ")[1], "the reset's round").toBe("Not needed");
    const deadOnly = bars(sheet([fx(1, { ...voidShape, ext_key: "lb-r0-i0", round_no: 5 })]));
    expect(deadOnly.length, "anti-vacuity: one bar").toBe(1);
    expect(deadOnly[0]!.split(" · ")[1], "a draw-dead line's round").toBe("No match");
  });

  it("X-DE-11 an \"if needed\" or an owed reset's round counts it as a match: 0 of 1 done", () => {
    for (const f of [IF_NEEDED_ROW(1), OWED_ROW(1)]) {
      const b = bars(sheet([f]));
      expect(b.length).toBe(1);
      expect(b[0]!.split(" · ")[1]).toBe("0 of 1 done");
    }
  });
});

describe("X-DE-11 a reset row no form can read renders as its plain status", () => {
  it("X-DE-11 cancelled, an abandon that carries a result, and a one-seat row: no throw, neither word, the status the row has", () => {
    const d = enUi as Record<string, string>;
    const odd: [string, RunSheetFixture, string][] = [
      ["a cancelled reset", reset(9, { status: "cancelled", outcome: null, home_entrant_id: null, away_entrant_id: null }), d["schedule.fstatus.cancelled"]!],
      ["an abandon that carries a result", reset(9, { status: "abandoned", outcome: { kind: "draw" } as never, home_entrant_id: "e1", away_entrant_id: "e2" }), d["schedule.fstatus.abandoned"]!],
    ];
    let checked = 0;
    for (const [name, f, word] of odd) {
      let html = "";
      expect(() => { html = row(f); }, `${name}: never throws`).not.toThrow();
      expect(text(html), `${name}: its own status word`).toContain(word);
      expect(text(html), `${name}: not "Not needed"`).not.toContain("Not needed");
      expect(text(html), `${name}: not "If needed"`).not.toContain("If needed");
      expect(html, `${name}: not the void row`).not.toContain('data-testid="run-sheet-void"');
      checked++;
    }
    // one seat held (a legacy staging row): neither a form nor the void predicate
    const oneSeat = reset(9, { status: "scheduled", outcome: null, home_entrant_id: "e1", away_entrant_id: null });
    expect(() => row(oneSeat), "one seat: never throws").not.toThrow();
    expect(text(row(oneSeat)), "one seat: not 'If needed'").not.toContain("If needed");
    checked++;
    expect(checked, "anti-vacuity").toBe(3);
  });

  it("X-DE-11 another void row keeps its own label: a cancelled match is struck and says cancelled, never \"Not needed\"", () => {
    const html = row(fx(2, { status: "cancelled", ext_key: "wb-r0-i0" }));
    expect(text(html)).toContain((enUi as Record<string, string>)["schedule.fstatus.cancelled"]!);
    expect(text(html)).not.toContain("Not needed");
    expect(html, "the positive pair: a cancelled match is struck").toContain("line-through");
  });
});

// M3 (fix rounds 1 and 2): `data-reset-form` is a stable locator hook on the unneeded reset's row. No spec reads it today (the e2e finds that row by `run-sheet-void` + `data-fixture-no`),
// so the attribute is pinned HERE: the unit test is its only reader, and it cannot be deleted or moved to another form without this test reddening.
describe("X-DE-11 fix round 1 (M3) the unneeded reset's row carries its form", () => {
  it("data-reset-form=\"not_owed\" is on the unneeded reset's row alone - not on the other forms, nor on a draw-dead void line", () => {
    expect(row(NOT_OWED_ROW()), "the unneeded reset").toContain('data-reset-form="not_owed"');
    expect(row(OWED_ROW()), "owed").not.toContain("data-reset-form");
    expect(row(IF_NEEDED_ROW()), "if needed").not.toContain("data-reset-form");
    expect(row(reset(9, { status: "decided", outcome: { kind: "win", winner: "e1", loser: "e2" } as never })), "played").not.toContain("data-reset-form");
    expect(row(fx(9, { ...voidShape, round_no: 5, lane: "LB", conditional: true, ext_key: "lb-r0-i0" })), "a draw-dead void line").not.toContain("data-reset-form");
    expect((row(NOT_OWED_ROW()).match(/data-reset-form="/g) ?? []).length, "once").toBe(1);
  });
});
