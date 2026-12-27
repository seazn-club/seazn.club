// P2 #8/#210: a knockout's run-sheet row said "Round 2 · ..." under a bar that said "Final" - the bar named the round by its place,
// the row by its number. The row now says what the bar says, by its own place (the third-place match shares the final's round and
// says so). The words are the dictionaries', in every locale; a league's row keeps "Round N". Rendered through the real sheet
// (`buildRunSheet` -> `RunSheet` -> `RunSheetRow`), never a row handed a label.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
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

function fx(no: number, round: number, o: Partial<RunSheetFixture> = {}): RunSheetFixture {
  return {
    id: `f${no}`, stage_id: "s1", fixture_no: no, round_no: round, seq_in_round: no, scheduled_at: `2026-09-05T1${round}:00:00.000Z`,
    status: "scheduled", court_name: null, court_id: null, venue_name: null, officials: [], outcome: null,
    home_entrant_id: "e1", away_entrant_id: "e2", home_slot_label: null, away_slot_label: null,
    lane: null, is_final: false, third_place: false, conditional: false, ext_key: null, ...o,
  };
}
// A four-entrant knockout: two semi-finals, then the final and the third-place match (both round 2).
const CUP = [fx(1, 1), fx(2, 1), fx(3, 2, { is_final: true }), fx(4, 2, { third_place: true })];

function sheet(fixtures: RunSheetFixture[], kind: string, locale: Locale): string {
  const stages = [{ id: "s1", seq: 1, kind, name: "Cup" }];
  return renderToStaticMarkup(
    <DictProvider dict={DICTS[locale]} locale={locale}>
      <RunSheet
        blocks={buildRunSheet({ fixtures, stages, tz: TZ, nowMs: NOW_MS })}
        stages={stages} tz={TZ} orgTz={TZ} nowMs={NOW_MS} matchMinutes={60}
        entrantNames={{ e1: "Alpha", e2: "Bravo" }} canEdit hrefFor={(f) => `/f/${f.fixture_no}`}
        filter="all" onFilter={() => {}} stageId={null}
      />
    </DictProvider>,
  );
}

/** The row's own text: from its `data-fixture-no` to the next row's (the bar above it is not in it). */
function rowText(html: string, no: number): string {
  const at = html.indexOf(`data-fixture-no="${no}"`);
  expect(at, `row ${no} drawn`).toBeGreaterThan(-1);
  const next = html.indexOf("data-fixture-no=", at + 1);
  return html.slice(at, next === -1 ? undefined : next).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

const say = (locale: Locale, key: string, n?: number) => (DICTS[locale][key] as string).replace("{n}", String(n));

describe("P2 #8/#210: a knockout row says its round's role, as its bar does", () => {
  it("every locale: the semi-finals, the final and the third-place match each say their role, never Round N", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const html = sheet(CUP, "knockout", locale);
      for (const [no, key] of [[1, "bracket.round.semi"], [2, "bracket.round.semi"], [3, "bracket.round.final"], [4, "bracket.round.thirdPlace"]] as const) {
        const text = rowText(html, no);
        expect(text, `${locale} row ${no}`).toContain(say(locale, key));
        expect(text, `${locale} row ${no}: not its round number`).not.toContain(say(locale, "schedule.round", no <= 2 ? 1 : 2));
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * 4);
  });

  it("a league's row keeps Round N", () => {
    const html = sheet([fx(1, 1), fx(2, 2)], "league", "en");
    expect(rowText(html, 2)).toContain(say("en", "schedule.round", 2));
    expect(rowText(html, 2)).not.toContain(say("en", "bracket.round.final"));
  });

  it("a ladder's row says Challenge: its rounds only count the challenges sent", () => {
    const html = sheet([fx(1, 1), fx(2, 2)], "ladder", "en");
    expect(rowText(html, 2)).toContain(say("en", "schedule.challenge"));
    expect(rowText(html, 2)).not.toContain(say("en", "schedule.round", 2));
  });
});
