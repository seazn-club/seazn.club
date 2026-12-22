// Chess online or over the board (plan 2026-12-21, Task 3): the competition page's divisions list says where each chess division is played, on the
// format line under its name, in both of the row's renderings (the phone card and the desktop row). A state, not a control, so a view-only member reads
// it too. node vitest, so this reads the static markup; the page's own wiring is in competition-page-online-unpaid.test.tsx.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { DivisionLedger, type LedgerRow } from "@/components/v2/desk/division-ledger";
import type { DeskDivision } from "@/server/usecases/competition-desk";

const desk: DeskDivision = {
  phase: "setting_up", attention: [], played: 0, total: 0, unscheduled: 0, in_play: 0, entrants: 3, next: null, needs_draw_stage: null,
  fixture_names: {}, display_tz: "UTC",
};
const row = (slug: string, extra: Partial<LedgerRow> = {}): LedgerRow => ({
  id: `id-${slug}`, name: `Chess ${slug}`, slug, sportKey: "boardgame", logoUrl: null, desk, statusLine: "0 of 0 played", formatLabel: "Swiss", ...extra,
});
const render = (rows: LedgerRow[], { canEdit = true, dict = en as Record<string, string> } = {}) =>
  renderToStaticMarkup(
    <DivisionLedger page={1} showFinished canEdit={canEdit} dict={dict as typeof en} org="org" comp="comp" locale="en" now="2026-12-21T09:00:00Z" rows={rows} />,
  );

/** Every tag in the markup, as its mode and its words. */
const tags = (html: string) =>
  [...html.matchAll(/<span[^>]*data-testid="play-mode-tag" data-mode="([^"]*)"[^>]*>.*?<span>([^<]*)<\/span><\/span>/g)].map((m) => ({ mode: m[1], words: m[2] }));
/** One row's two renderings, cut where the desktop grid opens. */
const layouts = (html: string) => {
  const cut = html.indexOf("hidden items-center gap-3");
  expect(html.indexOf("p-4 md:hidden"), "premise: the phone card is drawn first").toBeGreaterThan(-1);
  expect(cut, "premise: the desktop row is drawn after it").toBeGreaterThan(html.indexOf("p-4 md:hidden"));
  return [["phone", html.slice(0, cut)], ["desktop", html.slice(cut)]] as const;
};

const CASES = [
  { mode: "online", key: "playMode.online" },
  { mode: "over_the_board", key: "playMode.overTheBoard" },
] as const;

describe("the divisions list says where a chess division is played", () => {
  it.each(CASES)("$mode: one tag in the phone card and one in the desktop row", ({ mode, key }) => {
    const html = render([row("alpha", { playMode: mode })]);
    expect(tags(html)).toHaveLength(2);
    for (const [name, part] of layouts(html)) expect(tags(part), name).toEqual([{ mode, words: en[key] }]);
  });

  it("a row with no mode draws none: null (another sport) and absent (a caller that does not say)", () => {
    expect(tags(render([row("null", { playMode: null }), row("absent")]))).toEqual([]);
  });

  it("each row keeps its own mode in a mixed list", () => {
    const html = render([row("web", { playMode: "online" }), row("cup", { sportKey: "badminton", playMode: null }), row("hall", { playMode: "over_the_board" })]);
    const rows = html.split('data-testid="desk-ledger-row"').slice(1);
    expect(rows.map((r) => tags(r).map((x) => x.mode))).toEqual([["online", "online"], [], ["over_the_board", "over_the_board"]]);
  });

  it("sits on the format line: after the name, before the format, above the status line", () => {
    const html = render([row("alpha", { playMode: "online" })]);
    for (const [name, part] of layouts(html)) {
      const at = [">Chess alpha<", 'data-testid="play-mode-tag"', 'data-testid="desk-ledger-format"', "0 of 0 played"].map((s) => part.indexOf(s));
      expect(at.every((i) => i > -1), `${name}: premise, all four are drawn (${at.join(", ")})`).toBe(true);
      expect(at, name).toEqual([...at].sort((a, b) => a - b));
    }
  });

  it("is still drawn when the division has no format yet, and when its desk failed to load", () => {
    for (const extra of [{ formatLabel: null }, { desk: null }] as const) {
      const html = render([row("alpha", { playMode: "over_the_board", ...extra })]);
      for (const [name, part] of layouts(html)) expect(tags(part), `${name} ${JSON.stringify(extra)}`).toHaveLength(1);
    }
    expect(render([row("alpha", { playMode: "online", formatLabel: null })])).not.toContain('data-testid="desk-ledger-format"');
  });

  it("keeps the name column wide enough for the tag beside a Next column, and only in a list that draws a tag", () => {
    // Measured at 768: beside a Next column the name cell is 100px and "Over the board" is 126px, so the tag ran onto the progress bar.
    const next = { scheduled_at: "2026-12-28T11:00:00Z", in_play: false, home: "Alpha", away: "Bravo" } as DeskDivision["next"];
    const columns = (playMode: LedgerRow["playMode"]) => {
      const found = /md:grid-cols-\[([^\]]*)\]/.exec(render([row("alpha", { desk: { ...desk, next }, playMode }), row("beta")]));
      return found![1]!.split("_");
    };
    expect(columns("over_the_board")).toEqual(["36px", "minmax(8.5rem,1fr)", "140px", "130px", "minmax(0,1.4fr)", "auto"]);
    expect(columns(null)).toEqual(["36px", "1fr", "140px", "130px", "minmax(0,1.4fr)", "auto"]);
  });

  it("on the desktop row, a long surname wraps inside the Next cell and a format that wraps under the tag keeps a gap", () => {
    const next = { scheduled_at: "2026-12-28T11:00:00Z", in_play: false, home: "Wolfeschlegelsteinhausenbergerdorff", away: "Bravo" } as DeskDivision["next"];
    const desktop = layouts(render([row("alpha", { desk: { ...desk, next }, playMode: "over_the_board" })]))[1][1];
    expect(/<p class="([^"]*)">[^<]*Wolfeschlegel/.exec(desktop)?.[1]?.split(" "), "the Next cell").toContain("[overflow-wrap:anywhere]");
    expect(/<div class="([^"]*)"><span[^>]*data-testid="play-mode-tag"/.exec(desktop)?.[1]?.split(" "), "the tag and format line").toContain("gap-y-0.5");
  });

  it("a view-only member reads it too", () => {
    expect(tags(render([row("alpha", { playMode: "online" })], { canEdit: false }))).toHaveLength(2);
  });

  it("reads in each of the four languages", () => {
    let checked = 0;
    for (const [locale, dict] of Object.entries({ en, es, fr, nl } as Record<string, Record<string, string>>)) {
      for (const { mode, key } of CASES) {
        expect(dict[key], `${locale}: premise, the dictionary has ${key}`).toBeTruthy();
        expect(tags(render([row("alpha", { playMode: mode })], { dict })), `${locale} ${mode}`).toEqual([{ mode, words: dict[key] }, { mode, words: dict[key] }]);
        checked++;
      }
    }
    expect(checked).toBe(8);
  });
});
