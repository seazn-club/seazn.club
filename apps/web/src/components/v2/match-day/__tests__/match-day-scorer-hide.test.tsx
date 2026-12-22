// Match Day court card, Option A (owner rulings 2026-12-22): the scorer's QR left the page for ONE item in Court tools, "Create
// scoring link", which opens the console's own Remote scoring panel in a sheet. This file is the seam between the focus and that
// sheet, driven through the real CourtFocus / NoCourtFocus (the inert-seam class: an item nothing opens, or a sheet nothing mounts,
// is a scoring link nobody can make). The panel's own ENSURE at open is `device-link-panel-hide.test.tsx`'s.
//
// The rules are the owner's, written here, never read back from the component:
//   - offered to a writer for a match CALLED or PLAYING, on a court or on none; never to a view-only reader;
//   - the desk's scorer mark rides on the item while it complains (no_scorer / not_recording);
//   - the sheet is the match's: it names the match, makes the link as it opens, and closes when the court's match changes.
import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import en from "@/dictionaries/en/ui.json";
import publicEn from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import type { MatchDayCourt, MatchDayFixture } from "@/lib/match-day/types";
import { matchLabel } from "@/lib/match-day/view";
import { DeviceLinkPanel } from "@/components/v2/device-link-panel";
import { CourtFocus, NoCourtFocus, type MatchDayCtx } from "@/components/v2/match-day/court-focus";
import { CourtTools, ScoringLinkSheet, type CourtToolItem } from "@/components/v2/match-day/court-tools";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";

const dict = en as Dict;
const ctx: MatchDayCtx = {
  competitionId: "comp-1",
  orgSlug: "acme",
  compSlug: "open",
  locale: "en",
  tz: "Europe/London",
  dict,
  scoreDict: publicEn as Dict,
  viewerPlan: "pro",
  readOnly: false,
  frozen: false,
};

const fx = (o: Partial<MatchDayFixture> = {}): MatchDayFixture => ({
  id: "f-1",
  division_id: "d-1",
  division_name: "Girls U14",
  division_slug: "girls-u14",
  fixture_no: 7,
  sport_key: "badminton",
  stage_label: "Swiss round 3",
  stage_kind: "swiss",
  round: { code: "R3", label: "Round 3", coded: false },
  home: "Zara Khan",
  away: "Ella Brooks",
  home_entrant_id: "e-1",
  away_entrant_id: "e-2",
  headline: "0 – 0",
  summary: null,
  serving: null,
  started_at: "2026-10-31T11:20:00.000Z",
  called_at: null,
  stream: null,
  scorer_attention: null,
  live_video: null,
  live_seazn: false,
  format_line: null,
  court_stream: false,
  own_stream_code: false,
  ...o,
});
const court = (o: Partial<MatchDayCourt> = {}): MatchDayCourt => ({
  court_id: "c-3",
  court_name: "Court 3",
  venue_id: "venue-1",
  venue_name: "Main Hall",
  sport_noun: "court",
  state: "playing",
  current: fx(),
  in_use_by: null, in_use_blockers: [],
  free_since: null,
  queue: [],
  closure: null,
  stream_link: null,
  ...o,
});
const called = (o: Partial<MatchDayCourt> = {}) =>
  court({ state: "called", current: fx({ started_at: null, headline: null, called_at: "2026-10-31T11:31:00.000Z" }), ...o });
const scored = (attention: MatchDayFixture["scorer_attention"], o: Partial<MatchDayCourt> = {}) =>
  court({ current: fx({ scorer_attention: attention }), ...o });

const courtFocus = (c: MatchDayCourt, c2: MatchDayCtx = ctx, onChanged: () => void = () => {}): Parameters<typeof CourtFocus>[0] => ({
  ctx: c2,
  court: c,
  backLabel: "All courts",
  onBack: () => {},
  onChanged,
  onRefused: () => {},
  notice: null,
  refreshKey: "k",
  divisions: null,
});
const noCourt = (f: MatchDayFixture, c2: MatchDayCtx = ctx): Parameters<typeof NoCourtFocus>[0] => ({
  ctx: c2,
  fixture: f,
  backLabel: "All courts",
  onBack: () => {},
  onChanged: () => {},
});

type Island = { tree: () => ReactElement[] };
const itemsOf = (island: Island): CourtToolItem[] =>
  island.tree().filter((e) => e.type === CourtTools).flatMap((e) => propsOf(e).items as CourtToolItem[]);
const scoringItem = (island: Island) => itemsOf(island).find((i) => i.testId === "md-scoring-link");
const sheetsOf = (island: Island) => island.tree().filter((e) => e.type === ScoringLinkSheet);

describe("Create scoring link: offered to a writer for a called or playing match", () => {
  const OFFERED: [string, () => Island][] = [
    ["a called court", () => renderIsland(CourtFocus, courtFocus(called()))],
    ["a playing court", () => renderIsland(CourtFocus, courtFocus(court()))],
    ["a match on no court", () => renderIsland(NoCourtFocus, noCourt(fx()))],
    ["a frozen competition's playing court (it still scores, PB2)", () => renderIsland(CourtFocus, courtFocus(court(), { ...ctx, frozen: true }))],
  ];
  const NOT_OFFERED: [string, () => Island][] = [
    ["a view-only reader's called court", () => renderIsland(CourtFocus, courtFocus(called(), { ...ctx, readOnly: true }))],
    ["a view-only reader's playing court", () => renderIsland(CourtFocus, courtFocus(court(), { ...ctx, readOnly: true }))],
    ["a view-only reader's match on no court", () => renderIsland(NoCourtFocus, noCourt(fx(), { ...ctx, readOnly: true }))],
    ["a free court", () => renderIsland(CourtFocus, courtFocus(court({ state: "free", current: null })))],
  ];

  it("the table, row by row: the item, its words naming the match, and the sheet it opens (count reported; zero fails)", () => {
    let checked = 0;
    for (const [label, make] of OFFERED) {
      const island = make();
      const item = scoringItem(island);
      expect(item, label).toBeDefined();
      expect(item!.label, label).toBe(t(dict, "matchDay.tools.scoringLink"));
      expect(item!.hint, label).toBe(t(dict, "matchDay.tools.scoringLinkHint", { match: matchLabel(dict, fx()) }));
      expect(item!.dialog, label).toBe(true);
      expect(sheetsOf(island), `${label}: no sheet before the press`).toHaveLength(0);
      item!.onSelect!();
      const sheets = sheetsOf(island);
      expect(sheets, `${label}: the press opens the sheet`).toHaveLength(1);
      expect((propsOf(sheets[0]!).fixture as MatchDayFixture).id, label).toBe("f-1");
      checked++;
    }
    for (const [label, make] of NOT_OFFERED) {
      expect(scoringItem(make()), label).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(OFFERED.length + NOT_OFFERED.length);
  });

  it("the desk's scorer mark rides on the item for both kinds, and is absent when the desk says nothing", () => {
    let checked = 0;
    for (const attention of ["no_scorer", "not_recording"] as const) {
      const item = scoringItem(renderIsland(CourtFocus, courtFocus(scored(attention))))!;
      expect(JSON.stringify(walk(item.mark).map((e) => propsOf(e).kind ?? null)), attention).toContain(attention);
      checked++;
    }
    expect(scoringItem(renderIsland(CourtFocus, courtFocus(scored(null))))!.mark).toBeUndefined();
    expect(checked).toBe(2);
  });
});

describe("the sheet is the match's", () => {
  it("it hands the focus's own onChanged on (a live link IS a scorer, so the mark goes), and closes when the court's match changes", () => {
    const onChanged = () => {};
    const island = renderIsland(CourtFocus, courtFocus(court(), ctx, onChanged));
    scoringItem(island)!.onSelect!();
    expect(propsOf(sheetsOf(island)[0]!).onChanged).toBe(onChanged);
    // The next match on the court: the old match's sheet does not carry over to it.
    (island as unknown as { rerender: (p: Parameters<typeof CourtFocus>[0]) => void }).rerender(
      courtFocus(court({ current: fx({ id: "f-2" }) }), ctx, onChanged),
    );
    expect(sheetsOf(island)).toHaveLength(0);
  });

  it("the sheet mounts the console's own panel for that match, told to make the link as it opens, with the match's stage kind", () => {
    let checked = 0;
    for (const stage_kind of ["americano", "league"]) {
      const f = fx({ id: `f-${stage_kind}`, stage_kind });
      const panels = walk(ScoringLinkSheet({ ctx, fixture: f, onClose: () => {}, onChanged: () => {} })).filter((e) => e.type === DeviceLinkPanel);
      expect(panels, stage_kind).toHaveLength(1);
      expect(propsOf(panels[0]!), stage_kind).toMatchObject({ fixtureId: f.id, stageKind: stage_kind, autoShow: true, compact: true, embedded: true });
      checked++;
    }
    expect(checked).toBe(2);
  });
});
