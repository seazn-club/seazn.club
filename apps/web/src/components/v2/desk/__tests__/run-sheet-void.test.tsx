// W6 Task 14c (owner option C, staff half): a double elimination's VOID line reads as a muted "No match" row on the run sheet - no names, no strike,
// no status word, no Result link, no time to set - and its round's bar counts it as no match. Node env (AGENTS.md class 2): read off the real
// `RunSheetRow` / `RunSheet` markup. Every sentence is the dictionaries'; the void lines are the reference's (`doubleElimDeadLines`, dead === 2).
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { doubleElimDeadLines } from "../../../../../../../packages/reference/src/index.ts";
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
const voidLine = (no: number, o: Partial<RunSheetFixture> = {}) =>
  fx(no, { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null, home_slot_label: BYE_LABEL, away_slot_label: BYE_LABEL, ...o });
const awardedBye = (no: number) =>
  fx(no, { status: "forfeited", away_entrant_id: null, away_slot_label: BYE_LABEL, outcome: { kind: "award", winner: "e1", loser: null, reason: "bye" } as never });

function row(f: RunSheetFixture, locale: Locale = "en", canEdit = true): string {
  return renderToStaticMarkup(
    <DictProvider dict={DICTS[locale]} locale={locale}>
      <RunSheetRow stageKind="league" fixture={f} awaitsSettle={false} href="/f/1" tz={TZ} orgTz={TZ} nowMs={NOW_MS} canEdit={canEdit} entrantNames={{ e1: "Alpha", e2: "Bravo" }} />
    </DictProvider>,
  );
}

describe("W6 a void line's run sheet row", () => {
  it("W6 says it is no match in the reader's language, with no action, no strike, no status word and no link - in every locale", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const dict = DICTS[locale] as Record<string, string>;
      expect(typeof dict["schedule.voidLine"], `${locale}: the sentence exists`).toBe("string");
      const html = row(voidLine(9), locale);
      expect(html, `${locale}: its own testid`).toContain('data-testid="run-sheet-void"');
      expect(html, `${locale}: carries its fixture number (the e2e finds a row by it)`).toContain('data-fixture-no="9"');
      expect(text(html), `${locale}: the dictionary's sentence`).toContain(dict["schedule.voidLine"]);
      expect(html, `${locale}: no action at all`).not.toContain("data-row-action=\"result\"");
      expect(html, `${locale}: no link`).not.toContain("<a ");
      expect(html, `${locale}: no strike-through`).not.toContain("line-through");
      expect(html, `${locale}: not the bye row (byeRowsOf counts those)`).not.toContain("run-sheet-bye");
      expect(text(html), `${locale}: no status word`).not.toContain(dict["fixture.status.abandoned"] ?? "\u0000abandoned");
      for (const key of ["schedule.outcome.byeRound", "schedule.outcome.byeAdvance"]) expect(text(html), `${locale}: no bye sentence`).not.toContain(dict[key] ?? "\u0000");
      checked++;
    }
    expect(checked, "anti-vacuity: every locale").toBe(LOCALES.length);
  });

  it("W6 its ladder answer is 'none', carried on the row (data-row-action)", () => {
    expect(row(voidLine(9))).toContain('data-row-action="none"');
    expect(row(voidLine(9), "en", false), "a viewer without edit rights reads the same").toContain('data-row-action="none"');
  });

  it("W6 the pair: an abandoned line that is NOT void (a result, or a seat) is still an ordinary row with its Result", () => {
    const html = row(fx(2, { status: "abandoned", outcome: { kind: "draw" } as never, scheduled_at: null }));
    expect(html).not.toContain('data-testid="run-sheet-void"');
    expect(html).toContain('data-row-action="result"');
  });

  it("W6 the bye row is unchanged beside it: a bye still reads 'has a bye' under run-sheet-bye", () => {
    const html = row(awardedBye(1));
    expect(html).toContain('data-testid="run-sheet-bye"');
    expect(html).not.toContain("run-sheet-void");
  });
});

describe("W6 the round bar over a void line", () => {
  const stages = [{ id: "s1", seq: 1, kind: "double_elim", name: "DE" }];
  const sheet = (fixtures: RunSheetFixture[], locale: Locale = "en") =>
    renderToStaticMarkup(
      <DictProvider dict={DICTS[locale]} locale={locale}>
        <RunSheet
          blocks={buildRunSheet({ fixtures, stages, tz: TZ, nowMs: NOW_MS })} stages={stages} tz={TZ} orgTz={TZ} nowMs={NOW_MS} matchMinutes={60}
          entrantNames={{ e1: "Alpha", e2: "Bravo" }} canEdit hrefFor={(f) => `/f/${f.fixture_no}`} filter="all" onFilter={() => {}} stageId="s1" embedded
        />
      </DictProvider>,
    );
  const bars = (html: string): string[] =>
    [...html.matchAll(/<header[^>]*data-testid="run-sheet-round-bar"[^>]*>([\s\S]*?)<\/header>/g)].map((m) => text(m[1]!).replace(/\s+·/g, " ·"));
  const doneWords = (d: Record<string, string>, done: number, total: number) =>
    d[total === 1 ? "runsheet.round.done.one" : "runsheet.round.done.other"]!.replace("{done}", String(done)).replace("{total}", String(total));
  const byeWords = (d: Record<string, string>, n: number) => d[n === 1 ? "runsheet.round.byes.one" : "runsheet.round.byes.other"]!.replace("{count}", String(n));

  it("W6 n=5's losers' round 1 (a bye and the reference's void line) reads 'Bye', never '1 of 1 done', in every locale", () => {
    const ref = doubleElimDeadLines(5).filter((d) => d.dead === 2);
    expect(ref.length, "anti-vacuity: n=5 owes one void line").toBe(1);
    let checked = 0;
    for (const locale of LOCALES) {
      const d = DICTS[locale] as Record<string, string>;
      const html = sheet([awardedBye(1), voidLine(2, { seq_in_round: 2 })], locale);
      const b = bars(html);
      expect(b.length, `${locale}: one bar`).toBe(1);
      expect(b[0]!.split(" · ").slice(1)[0], `${locale}: the bar says it is one bye`).toBe(byeWords(d, 1));
      expect(b[0], `${locale}: never 1 of 1 done`).not.toContain(doneWords(d, 1, 1));
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("W6 a round of the void line alone says 'No match' (the tile's word), not '1 bye' and not '0 of 0'", () => {
    const d = DICTS.en as Record<string, string>;
    const b = bars(sheet([voidLine(1)]));
    expect(b[0]!.split(" · ")[1]).toBe(d["bracket.voidTile"]);
  });

  it("W6 beside one real waiting match the bar counts the match alone: 0 of 1", () => {
    const d = DICTS.en as Record<string, string>;
    expect(bars(sheet([voidLine(1), fx(2)]))[0]!.split(" · ")[1]).toBe(doneWords(d, 0, 1));
  });
});
