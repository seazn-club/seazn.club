// Match Day's Start match on a called court whose division nobody has started (owner rulings 2026-12-22, mdc01): the division's own
// Start confirmation opens OVER Match Day. Cancel sends nothing and leaves the organiser on the day with the match still called; Confirm
// starts the division, then goes on to the pad to start the match as the card's plain press does. The owner's clarification the same
// day: another match of the division live means no popup - the press just starts the match.
//
// WHY THE HARNESS: vitest here is `environment: "node"`, so the island's own handlers are pressed through `_hook-harness`, and what it
// DID is read off its requests and its router. The shell's filter is read off the ctx it hands the court focus, and the court card's
// button off the real focus's markup.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";

/** Every request the island made, in order, with the router's pushes in the same log so their ORDER can be read. */
const log = vi.hoisted(() => ({ entries: [] as string[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (url: string, options?: { method?: string }) => {
      log.entries.push(`${options?.method ?? "GET"} ${url}`);
      return Promise.resolve({ generated: 0 });
    },
  };
});
const nav = vi.hoisted(() => ({
  push: (href: string) => void log.entries.push(`push ${href}`),
  refresh: () => void log.entries.push("refresh"),
  replace: (href: string) => void log.entries.push(`replace ${href}`),
}));
/** `useSearchParams` outside the app router reads a context the node harness has none of: null, the shell's "no address to read". */
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => nav,
  useSearchParams: () => null,
}));
vi.mock("@/components/v2/desk/band-poll", () => ({ browserBandPollDeps: () => ({}), startBandPolling: () => () => {} }));

import en from "@/dictionaries/en/ui.json";
import publicEn from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { routes } from "@/lib/routes";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { MatchDayCourt, MatchDayFixture, MatchDayView } from "@/lib/match-day/types";
import { NO_FROZEN_NAMES } from "@/lib/match-day/frozen-names";
import type { DivisionStartIn } from "@/components/v2/fixture-console";
import { StartConfirmDialog } from "@/components/v2/start-confirm-dialog";
import { CalledStartMatch } from "../called-start-match";
import { CourtFocus, type MatchDayCtx } from "../court-focus";
import { MatchDayShell, type MatchDayShellProps } from "../match-day-shell";

const dict = en as Dict;
const DIV = "d-u14";

const fx = (o: Partial<MatchDayFixture> = {}): MatchDayFixture => ({
  id: "f-1",
  division_id: DIV,
  division_name: "Girls U14",
  division_slug: "girls-u14",
  fixture_no: 7,
  sport_key: "badminton",
  stage_label: "Group A",
  stage_kind: "league",
  round: { code: "R1", label: "Round 1", coded: false },
  home: "Zara Khan",
  away: "Ella Brooks",
  home_entrant_id: "e-zara",
  away_entrant_id: "e-ella",
  headline: null,
  summary: null,
  serving: null,
  started_at: null,
  called_at: "2026-10-31T11:31:00.000Z",
  stream: null,
  scorer_attention: null,
  live_video: null,
  live_seazn: false,
  format_line: null,
  court_stream: false,
  own_stream_code: false,
  ...o,
});

const court = (id: string, o: Partial<MatchDayCourt> = {}): MatchDayCourt => ({
  court_id: id,
  court_name: `Court ${id}`,
  venue_id: "venue-1",
  venue_name: "Main Hall",
  sport_noun: "court",
  state: "free",
  current: null,
  in_use_by: null,
  in_use_blockers: [],
  free_since: null,
  queue: [],
  closure: null,
  stream_link: null,
  ...o,
});

const view = (courts: MatchDayCourt[], playing_no_court: MatchDayFixture[] = []): MatchDayView => ({
  competition_id: "comp-1",
  date: "2026-10-31",
  tz: "Europe/London",
  now: "2026-10-31T11:40:00.000Z",
  courts,
  playing_no_court,
  needs_you: [],
  results_owed: 0,
  fixtures_today: 0,
  venues_today: [],
  online_rounds: [],
  online_failed: false,
  boards_unread: [],
  frozen: false,
});

const offer: DivisionStartIn = {
  divisionId: DIV,
  entrantsLine: "closes",
  competitionPromotes: false,
  unlistedDraft: false,
  settingsHref: "/o/acme/c/westway-open/settings",
  board: [],
  entrantNames: {},
};

const ctx: MatchDayCtx = {
  competitionId: "comp-1",
  orgSlug: "acme",
  compSlug: "westway-open",
  locale: "en",
  tz: "Europe/London",
  dict,
  scoreDict: publicEn as Dict,
  viewerPlan: "pro",
  readOnly: false,
  frozen: false,
};

const PAD = routes.fixture("acme", "westway-open", "girls-u14", 7);
const CALLED = court("c-1", { state: "called", current: fx() });
const PLAYING_SAME = court("c-2", { state: "playing", current: fx({ id: "f-2", fixture_no: 8, started_at: "2026-10-31T11:20:00.000Z", called_at: null }) });
const PLAYING_OTHER = court("c-2", {
  state: "playing",
  current: fx({ id: "f-9", division_id: "d-other", fixture_no: 3, started_at: "2026-10-31T11:20:00.000Z", called_at: null }),
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const button = (tree: ReactElement[]) => {
  const el = tree.find((node) => propsOf(node)["data-testid"] === "md-start-match");
  if (!el) throw new Error("the card drew no Start match");
  return el;
};
const dialog = (tree: ReactElement[]) => {
  const el = tree.find((node) => node.type === StartConfirmDialog);
  if (!el) throw new Error("the card mounts no division Start confirmation");
  return propsOf(el) as Parameters<typeof StartConfirmDialog>[0];
};

beforeEach(() => {
  log.entries.length = 0;
});

describe("Start match on a called court asks the division's Start over Match Day", () => {
  it("Cancel: the press opens the popup HERE; Cancel shuts it, sends nothing, and the organiser stays on Match Day", async () => {
    const card = renderIsland(CalledStartMatch, { ctx, padHref: PAD, offer });
    expect(dialog(card.tree()).open, "shut before the press").toBe(false);
    expect(dialog(card.tree()).fromMatch, "the header's dialog in its from-a-match form").toBe(true);
    (propsOf(button(card.tree())).onClick as () => void)();
    await flush();
    expect(dialog(card.tree()).open, "the press opens the division's Start confirmation").toBe(true);
    expect(log.entries, "the press alone sends nothing and goes nowhere").toEqual([]);

    dialog(card.tree()).onCancel();
    await flush();
    expect(dialog(card.tree()).open, "Cancel shuts it").toBe(false);
    expect(log.entries, "Cancel: no start, no navigation - Match Day stays, the match stays called").toEqual([]);
    expect(propsOf(button(card.tree())).disabled, "Start match can be pressed again").toBe(false);
  });

  it("Confirm: the division is started, THEN the pad opens to start the match as the plain press does", async () => {
    const card = renderIsland(CalledStartMatch, { ctx, padHref: PAD, offer });
    (propsOf(button(card.tree())).onClick as () => void)();
    await flush();
    dialog(card.tree()).onConfirm();
    await flush();
    await flush();
    expect(log.entries).toEqual([`POST /api/v1/divisions/${DIV}/start`, `push ${PAD}#start-match`]);
    expect(dialog(card.tree()).open, "the popup closed before the POST").toBe(false);
    expect(propsOf(button(card.tree())).disabled, "the button stays off while the pad loads: no second start").toBe(true);
  });
});

describe("the owner's clarification: another match of the division live means no popup", () => {
  /** The ctx the real shell hands its court focus, for a day. */
  const shellCtx = (day: MatchDayView): MatchDayCtx => {
    const props: MatchDayShellProps = {
      competitionId: "comp-1",
      competitionName: "Westway Open",
      orgSlug: "acme",
      compSlug: "westway-open",
      locale: "en",
      divisions: [],
      divisionStarts: { [DIV]: offer },
      initial: day,
      dict,
      scoreDict: publicEn as Dict,
      viewerPlan: "pro",
      frozenNames: NO_FROZEN_NAMES,
    };
    const focus = renderIsland(MatchDayShell, props).tree().find((el) => el.type === CourtFocus);
    if (!focus) throw new Error("the shell focused no court");
    return (propsOf(focus) as Parameters<typeof CourtFocus>[0]).ctx;
  };
  /** The real court focus's markup for the called court, under that ctx. */
  const startTag = (c: MatchDayCtx) => {
    const html = renderToStaticMarkup(
      <DictProvider dict={dict} locale="en">
        <CourtFocus ctx={c} court={CALLED} backLabel="All courts" onBack={() => {}} onChanged={() => {}} onRefused={() => {}} refreshKey="k" divisions={null} />
      </DictProvider>,
    );
    return html.match(/<[^>]*data-testid="md-start-match"[^>]*>/)?.[0] ?? "";
  };

  it("EMPTY CASE FIRST: nothing live in the division - the card's Start match is the popup's button", () => {
    const c = shellCtx(view([CALLED]));
    expect(Object.keys(c.divisionStarts ?? {})).toEqual([DIV]);
    const tag = startTag(c);
    expect(tag, "a button that opens a dialog").toMatch(/^<button[^>]*aria-haspopup="dialog"/);
    expect(tag).not.toContain("href=");
  });

  it("another division's match live: this division is still asked (the live match is not this division's)", () => {
    const c = shellCtx(view([CALLED, PLAYING_OTHER]));
    expect(Object.keys(c.divisionStarts ?? {})).toEqual([DIV]);
    expect(startTag(c)).toMatch(/^<button/);
  });

  it("another match of the division live on a court: no popup - Start match goes to the pad and starts the match directly", () => {
    const c = shellCtx(view([CALLED, PLAYING_SAME]));
    expect(c.divisionStarts?.[DIV], "the shell drops the division's offer").toBeUndefined();
    const tag = startTag(c);
    expect(tag).toMatch(/^<a /);
    expect(tag).toContain(`href="${PAD}#start-match"`);
    expect(tag).not.toContain("aria-haspopup");
  });

  it("a match of the division in play on no court counts the same", () => {
    const c = shellCtx(view([CALLED], [fx({ id: "f-3", fixture_no: 9, started_at: "2026-10-31T11:20:00.000Z", called_at: null })]));
    expect(c.divisionStarts?.[DIV]).toBeUndefined();
    expect(startTag(c)).toContain(`href="${PAD}#start-match"`);
  });

  it("a view-only reader and a frozen competition are never asked, whatever the offers say", () => {
    const c = shellCtx(view([CALLED]));
    expect(startTag({ ...c, readOnly: true }), "view-only: no Start match at all").toBe("");
    const frozen = startTag({ ...c, frozen: true });
    expect(frozen, "frozen: the plain press to the pad").toContain(`href="${PAD}#start-match"`);
  });
});
