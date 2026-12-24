// Match Day task F1 (owner ruling 10-31 (1)): the page hands the shell the BILLING freeze — the competition page's own fact,
// `getCompetition(…).frozen` — so a frozen competition's Match Day offers no Call and no Undo call and says why. The shell's half
// (the fact reaching every panel) is match-day-ssr.test.tsx's "F1"; the server's refusal is match-day-call.test.ts's. This is the
// seam between them: the page itself is rendered (an async server component, called directly), its reads mocked.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { MatchDayCourt, MatchDayView } from "@/lib/match-day/types";

const h = vi.hoisted(() => ({
  frozen: false as boolean | undefined,
  canEdit: true,
  needs: [] as MatchDayView["needs_you"],
  courts: [] as MatchDayView["courts"],
  /** What `listFrozenCompetitions` answers (a database read, so doubled here; its own suite holds it to the persisted set). */
  frozenRows: [] as { id: string; name: string; slug: string }[],
  frozenReadFails: false,
  frozenReads: 0,
  divisions: [] as { id: string; name: string; status: string }[],
}));

vi.mock("@/server/page-auth", () => ({
  requireCompetitionPage: async () => ({
    auth: { orgId: "org-1" },
    org: { id: "org-1", name: "Riverside CC", slug: "riverside" },
    competition: { id: "comp-1", name: "Summer League", slug: "summer-league" },
    canEdit: h.canEdit,
  }),
}));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: async () => ({ id: "comp-1", name: "Summer League", slug: "summer-league", frozen: h.frozen }),
  listFrozenCompetitions: async () => {
    h.frozenReads++;
    if (h.frozenReadFails) throw new Error("db down");
    return h.frozenRows;
  },
}));
vi.mock("@/server/usecases/match-day", () => ({
  getMatchDay: async (): Promise<MatchDayView> => ({
    competition_id: "comp-1",
    date: "2026-11-07",
    tz: "Europe/London",
    now: "2026-11-07T11:00:00.000Z",
    courts: h.courts,
    playing_no_court: [],
    needs_you: h.needs,
    results_owed: 0,
    fixtures_today: 0,
    venues_today: [],
    online_rounds: [],
    online_failed: false,
    boards_unread: [],
    frozen: false,
  }),
}));
vi.mock("@/server/usecases/divisions", () => ({ listDivisions: async () => h.divisions }));
// An unstarted division's Start offer is four database reads (its own suite holds it); none is offered here.
vi.mock("@/server/division-start-offer", () => ({ divisionStartOffer: async () => undefined }));
vi.mock("@/lib/entitlements", () => ({ orgPlanKey: async () => "community" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
// Online Chess credits: the currency the pay-and-open receipt's credits chooser charges in (a database + cookie read, so doubled; the call is counted).
const currencyRead = vi.hoisted(() => ({ calls: [] as (string | null)[] }));
vi.mock("@/lib/currency-server", () => ({
  preferredCurrency: async (orgId: string | null) => {
    currencyRead.calls.push(orgId);
    return "eur";
  },
}));

// Discount switch Task 3b: the sale on the Seazn credit packs, for the credits chooser inside the pay-and-open receipt. The setting read is doubled
// and counted; `streamPackSalePercent` runs for real over it.
const saleRead = vi.hoisted(() => ({ calls: 0, answer: null as { percent: number; couponId: string } | null, fails: false }));
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    saleRead.calls++;
    if (saleRead.fails) throw new Error("settings store unavailable");
    return { stream_credit_packs: saleRead.answer, pro: null, event_pass: null };
  },
}));

// PR 4 D3: what each kind of destination costs on THIS competition (an Event Pass is competition-scoped): the server's one read, doubled here and
// counted. The real table is `streamCostsFor` (server/__tests__/stream-costs.test.ts).
const costRead = vi.hoisted(() => ({ calls: [] as [string, string][], fails: false }));
vi.mock("@/server/stream-costs", () => ({
  streamCostsFor: async (orgId: string, competitionId: string) => {
    costRead.calls.push([orgId, competitionId]);
    if (costRead.fails) throw new Error("the cost read failed");
    return { marker: "the-table" };
  },
}));

import Page from "../page";
import { t } from "@/lib/i18n-runtime";
import { TIEBREAK_WON_KEY } from "@/lib/extra-games";
import type { Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import { needsYouItems } from "@/components/v2/desk/needs-you";
import { MatchDayShell } from "@/components/v2/match-day/match-day-shell";
import { StartCompetitionBanner } from "@/components/v2/start-competition";
import { walk } from "@/components/__tests__/_hook-harness";
import { OnlineList } from "@/components/v2/match-day/online-list";
import { NOW, checkinRound, earlier } from "@/components/v2/match-day/__tests__/_online-fixtures";
import { FROZEN_NAMES_SHOWN, NO_FROZEN_NAMES, frozenNamesFor, type FrozenNames } from "@/lib/match-day/frozen-names";
import type { CompetitionDesk } from "@/server/usecases/competition-desk";
import type { Attention } from "@/lib/division-phase";

const SRC = resolve(__dirname, "../../../../../../..");

const render = async () =>
  renderToStaticMarkup(
    await Page({ params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }), searchParams: Promise.resolve({}) }),
  );

/** Every element the page itself returns: its own tree, not what the components in it draw. */
const pageElements = async (search: Record<string, string | string[] | undefined> = {}) =>
  walk(await Page({ params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }), searchParams: Promise.resolve(search) }));

/** The one shell element in the page (the Start competition banner may sit beside it); its props are what crosses to the client. */
const shellElement = async <P,>(search: Record<string, string | string[] | undefined> = {}): Promise<{ props: P }> => {
  const shells = (await pageElements(search)).filter((el) => el.type === MatchDayShell);
  expect(shells.length, "the page mounts exactly one shell").toBe(1);
  return { props: shells[0]!.props as P };
};

describe("F1 — the Match Day page hands the shell the competition's billing freeze", () => {
  beforeEach(() => {
    h.frozen = false;
    h.canEdit = true;
  });

  it("EMPTY CASE FIRST: not frozen (false, or a row that never says) — no frozen line", async () => {
    expect(await render()).not.toContain('data-testid="md-frozen"');
    h.frozen = undefined;
    expect(await render()).not.toContain('data-testid="md-frozen"');
  });

  it("frozen: the page says why, in the reader's words", async () => {
    h.frozen = true;
    const html = await render();
    expect(html).toContain('data-testid="md-frozen"');
    expect(html).toContain(t(en as Dict, "matchDay.frozen").replace(/'/g, "&#x27;"));
  });
});

// Court stream (Task 12): "Stream this court" asks the ORGANISATION for its channels, and the dictionary the island is given carries the
// stream panel's refusal words for a court's refused automatic start. Both are seams the shell's own suites cannot see: a literal or a
// missing prop compiles and renders, and only the court's link action (or its refusal line) quietly goes.
describe("court stream - the page hands the shell its organisation and the refusal words", () => {
  const shellProps = async () => (await shellElement<{ orgId?: string; dict: Dict }>()).props;

  it("orgId is the page's authorised organisation, and the dictionary carries the stream panel's refusal lines", async () => {
    h.frozen = false;
    h.canEdit = true;
    const props = await shellProps();
    expect(props.orgId).toBe("org-1");
    expect(props.dict["stream.auto.refusal.no_credit"]).toBe((en as Dict)["stream.auto.refusal.no_credit"]);
    expect(props.dict["stream.auto.refused"]).toBe((en as Dict)["stream.auto.refused"]);
    expect(props.dict["matchDay.courtStream.link"]).toBe((en as Dict)["matchDay.courtStream.link"]);
  });
});

// Online Chess credits (plan Task 12): the pay-and-open receipt on Match Day offers the credits chooser in the organisation's currency, so the page reads it
// and hands it to the shell - for the organiser who can open a round, and for no one else (a viewer's page never draws the receipt and pays nothing).
describe("Online Chess credits - the page hands the shell the organisation's currency, for an organiser only", () => {
  const shellProps = async () => (await shellElement<{ currency?: string; orgId?: string }>()).props;

  it("an organiser's page carries the currency read for THIS organisation", async () => {
    h.frozen = false;
    h.canEdit = true;
    currencyRead.calls.length = 0;
    const props = await shellProps();
    expect(props.currency).toBe("eur");
    expect(currencyRead.calls).toEqual([props.orgId]);
    expect(props.orgId, "premise: the page's authorised organisation").toBe("org-1");
  });

  it("a view-only reader's page carries none and the read is never made (the pair)", async () => {
    h.frozen = false;
    h.canEdit = false;
    currencyRead.calls.length = 0;
    const props = await shellProps();
    expect(props.currency).toBeUndefined();
    expect(currencyRead.calls).toEqual([]);
  });
});

// Discount switch Task 3b: the page hands the shell the Seazn credit pack sale - the seam where a page that never passes it would compile,
// render and draw the list price inside the one receipt that is opened because the balance is short.
describe("Task 3b - the page hands the shell the Seazn credit pack sale, for an organiser only", () => {
  const shellProps = async () => (await shellElement<{ discountPercent?: number | null; currency?: string }>()).props;
  const reset = (canEdit: boolean) => {
    h.frozen = false;
    h.canEdit = canEdit;
    saleRead.calls = 0;
    saleRead.answer = null;
    saleRead.fails = false;
  };

  it("an organiser's page carries the stored percent while the switch is on, and null while it is off - read once", async () => {
    let checked = 0;
    for (const percent of [5, 50, 90]) {
      reset(true);
      saleRead.answer = { percent, couponId: "co_fake" };
      expect((await shellProps()).discountPercent, `percent ${percent}`).toBe(percent);
      expect(saleRead.calls, `percent ${percent}: one read`).toBe(1);
      checked++;
    }
    reset(true);
    expect((await shellProps()).discountPercent, "off").toBeNull();
    expect(checked).toBe(3);
  });

  it("a view-only reader's page carries none and the read is never made (the pair)", async () => {
    reset(false);
    saleRead.answer = { percent: 50, couponId: "co_fake" };
    const props = await shellProps();
    expect(props.discountPercent).toBeUndefined();
    expect(saleRead.calls).toBe(0);
  });

  it("fails soft: a setting that cannot be read is no sale, and the page still renders with its currency", async () => {
    reset(true);
    saleRead.fails = true;
    const props = await shellProps();
    expect(props.discountPercent).toBeNull();
    expect(props.currency, "the rest of the page is untouched").toBe("eur");
  });
});

// PR 4 D3 (m9): the court sheet's radios say what a stream to each costs. The cost is read on the server and crosses to the island as a prop - the
// seam where a page that never passes it would compile, render and leave every radio silent.
describe("PR 4 D3 - the page hands the shell the stream cost table, for an organiser only", () => {
  const shellProps = async () => (await shellElement<{ streamCosts?: unknown; orgId?: string }>()).props;

  it("an organiser's page carries the table read for THIS organisation and THIS competition, once", async () => {
    h.frozen = false;
    h.canEdit = true;
    costRead.calls.length = 0;
    const props = await shellProps();
    expect(props.streamCosts).toEqual({ marker: "the-table" });
    expect(costRead.calls).toEqual([["org-1", "comp-1"]]);
  });

  it("a view-only reader's page carries none and the read is never made (the pair)", async () => {
    h.frozen = false;
    h.canEdit = false;
    costRead.calls.length = 0;
    const props = await shellProps();
    expect(props.streamCosts).toBeUndefined();
    expect(costRead.calls).toEqual([]);
  });

  it("fails soft: a cost read that throws leaves the sheet without a cost line, and the page still renders", async () => {
    h.frozen = false;
    h.canEdit = true;
    costRead.calls.length = 0;
    costRead.fails = true;
    try {
      expect((await shellProps()).streamCosts).toBeUndefined();
      expect(costRead.calls, "the read WAS attempted - the missing table is a fallback, not a skipped call").toEqual([["org-1", "comp-1"]]);
      expect(await render(), "the page renders the competition").toContain("Summer League");
    } finally {
      costRead.fails = false;
    }
  });
});

// Match Day PB3 item 7: the banner names the org's frozen competitions. The page reads them (the persisted set, through
// `listFrozenCompetitions`), cuts them with `frozenNamesFor` and hands the shell the result as a REQUIRED prop - so this is the seam
// where a literal `NO_FROZEN_NAMES` would compile, render and quietly take the names off the banner.
describe("PB3 item 7 - the page names the frozen competitions on the banner", () => {
  const ROWS = [
    { id: "c-a", name: "Autumn League", slug: "autumn-league" },
    { id: "comp-1", name: "Summer League", slug: "summer-league" },
    { id: "c-w", name: "Winter Cup", slug: "winter-cup" },
    { id: "c-x", name: "Xmas Cup", slug: "xmas-cup" },
    { id: "c-y", name: "Yule Cup", slug: "yule-cup" },
  ];
  const shellProps = async () => (await shellElement<{ frozenNames: FrozenNames }>()).props;

  beforeEach(() => {
    h.frozen = true;
    h.canEdit = true;
    h.needs = [];
    h.frozenRows = ROWS;
    h.frozenReadFails = false;
    h.frozenReads = 0;
  });

  it("EMPTY CASE FIRST: a competition that is not frozen names nothing and does not even ask", async () => {
    h.frozen = false;
    expect((await shellProps()).frozenNames).toEqual(NO_FROZEN_NAMES);
    expect(h.frozenReads, "no read for an in-quota org").toBe(0);
    expect(await render()).not.toContain('data-testid="md-frozen-names"');
  });

  it("frozen: this competition first, then the others in the server's order, a count for the rest, all drawn in the page", async () => {
    const out = (await shellProps()).frozenNames;
    expect(h.frozenReads).toBeGreaterThan(0);
    expect(out).toEqual(frozenNamesFor(ROWS, "comp-1"));
    expect(out.shown.map((r) => r.id), "this one, then the server's order (not re-sorted)").toEqual(["comp-1", "c-a", "c-w"]);
    expect(out.more, "five frozen, the cap named, the rest counted").toBe(ROWS.length - FROZEN_NAMES_SHOWN);
    const html = await render();
    expect(html).toContain('data-testid="md-frozen-names"');
    for (const r of out.shown) expect(html).toContain(r.name);
    expect(html).toContain(t(en as Dict, "matchDay.frozenMore", { count: out.more }));
    // The names beyond the cap are NOT drawn - they are counted.
    expect(html).not.toContain("Yule Cup");
  });

  it("a viewer's page asks for nothing and names nothing (the banner is the organiser's)", async () => {
    h.canEdit = false;
    expect((await shellProps()).frozenNames).toEqual(NO_FROZEN_NAMES);
    expect(h.frozenReads).toBe(0);
    expect(await render()).not.toContain('data-testid="md-frozen-names"');
  });

  it("fails soft: a read that throws leaves the banner as it was, with no names, instead of failing the page", async () => {
    h.frozenReadFails = true;
    expect((await shellProps()).frozenNames).toEqual(NO_FROZEN_NAMES);
    expect(h.frozenReads, "the read WAS attempted - the empty answer is a fallback, not a skipped call").toBeGreaterThan(0);
    const html = await render();
    expect(html).toContain('data-testid="md-frozen"');
    expect(html).not.toContain('data-testid="md-frozen-names"');
  });
});

// Task G5 (final review): a viewer's Match Day page carries no Needs-you rows. The shell already draws none for a view-only reader
// (`needsYou = readOnly ? [] : view.needs_you`), so the markup alone cannot tell the two apart - the rows are in the PAYLOAD, the
// `initial` prop the page hands the client island, which serialises into the HTML of the response. The competition page strips
// them the same way (`desk && canEdit ? needsYouItems(...) : []`). The rows are the desk's own, built by `needsYouItems`.
describe("G5 — a viewer's Match Day payload has no Needs-you rows", () => {
  const ATTENTION: Attention[] = [
    { kind: "no_scorer", count: 1, fixtureIds: ["f-ns"], minutesSinceKickoff: 12 },
    { kind: "unscheduled", count: 2 },
  ];
  const rows = (): MatchDayView["needs_you"] => {
    const desk = {
      divisions: new Map([["d-u14", { attention: ATTENTION, fixture_names: { "f-ns": { home: "Zara Khan", away: "Ella Brooks", fixture_no: 7 } } }]]),
    } as unknown as CompetitionDesk;
    return needsYouItems(en as Dict, desk, [{ id: "d-u14", name: "Girls U14", slug: "girls-u14", sport_key: "badminton" }], "riverside", "summer-league", "en");
  };
  const shellOf = () => shellElement<{ initial: MatchDayView }>();
  /** Text only a Needs-you row carries (its division name), read off the rows themselves rather than typed here. */
  const marker = (r: MatchDayView["needs_you"]) => r[0]!.title;

  beforeEach(() => {
    h.frozen = false;
    h.canEdit = true;
    h.needs = [];
  });

  it("EMPTY CASE FIRST: an organiser's payload keeps the desk's rows, and its page draws the button (so a strip that always empties cannot pass)", async () => {
    h.needs = rows();
    expect(h.needs.length).toBeGreaterThan(0);
    const shell = await shellOf();
    expect(shell.props.initial.needs_you).toEqual(h.needs);
    expect(JSON.stringify(shell.props)).toContain(marker(h.needs));
    expect(await render()).toContain('data-testid="md-needs-you-toggle"');
  });

  it("a viewer: no rows in the payload (none in what serialises to the client either), no button in the page", async () => {
    h.canEdit = false;
    h.needs = rows();
    const rowCount = h.needs.length;
    expect(rowCount).toBeGreaterThan(0);
    const shell = await shellOf();
    expect(shell.props.initial.needs_you).toEqual([]);
    expect(JSON.stringify(shell.props)).not.toContain(marker(h.needs));
    expect(JSON.stringify(shell.props)).not.toContain("needs_you\":[{");
    const html = await render();
    expect(html).not.toContain('data-testid="md-needs-you-toggle"');
    expect(html).toContain('data-testid="md-read-only"');
    // The rest of the view is untouched: only the rows are withheld.
    expect(shell.props.initial.competition_id).toBe("comp-1");
  });

  // Match Day blockers: the first paint is the other door to a court's blocker list (it names another competition's match), and
  // it serialises the same way. The poll's route is blockers-by-role.test.ts's; this is the page's own strip.
  describe("a court another competition has in use - its blocker list, on the first paint", () => {
    const heldCourt = (): MatchDayCourt => ({
      court_id: "court-1", court_name: "Court 1", venue_id: "hall-a", venue_name: "Hall A", sport_noun: "court",
      state: "in_use_elsewhere", current: null, in_use_by: "Winter Open", free_since: null, queue: [], closure: null, stream_link: null,
      in_use_blockers: [
        {
          fixture_id: "fx-stuck", competition_name: "Winter Open", division_name: "Stuck Division", fixture_no: 4, court_name: "Court 1",
          path: "/o/riverside/c/winter-open/d/stuck-division/f/4", held: "playing",
          activity: { kind: "started", at: "2026-10-01T09:00:00.000Z" }, home: "Zed Zane", away: "Yul Yates", people: [],
        },
      ],
    });
    /** Text only the blocker carries (never the court, whose `in_use_by` is every reader's). */
    const ONLY_THE_BLOCKERS = ["fx-stuck", "Stuck Division", "/o/riverside/c/winter-open/d/stuck-division/f/4", "Zed Zane"];

    beforeEach(() => {
      h.needs = rows();
      h.courts = [heldCourt()];
    });
    afterEach(() => {
      h.courts = [];
      h.needs = [];
    });

    it("an organiser's payload keeps the court's list and the desk's rows (so a strip that always empties cannot pass)", async () => {
      expect(h.courts[0]!.in_use_blockers.length, "premise: the view read answers a list to keep").toBeGreaterThan(0);
      const { props } = await shellOf();
      expect(props.initial.courts.map((c) => c.in_use_blockers)).toEqual([heldCourt().in_use_blockers]);
      expect(props.initial.needs_you).toEqual(h.needs);
      for (const text of ONLY_THE_BLOCKERS) expect(JSON.stringify(props), text).toContain(text);
    });

    it("a viewer's payload has neither: both empty, nothing of the other match serialises, and the court still says who has it", async () => {
      h.canEdit = false;
      expect(h.courts[0]!.in_use_blockers.length, "premise: the view read answers a list to strip").toBeGreaterThan(0);
      expect(h.needs.length, "premise: and rows to strip").toBeGreaterThan(0);
      const { props } = await shellOf();
      expect(props.initial.courts.map((c) => c.in_use_blockers)).toEqual([[]]);
      expect(props.initial.needs_you).toEqual([]);
      let checked = 0;
      for (const text of ONLY_THE_BLOCKERS) {
        expect(JSON.stringify(props), text).not.toContain(text);
        checked++;
      }
      expect(checked, "anti-vacuity: every blocker-only text looked for").toBe(4);
      expect(props.initial.courts[0]).toMatchObject({ court_name: "Court 1", state: "in_use_elsewhere", in_use_by: "Winter Open" });
    });
  });
});

// Match Day online, Task 6 (the flag it once handed over is retired, Task 10): the page hands the shell the two things only the page knows -
// the `?board=` and `?round=` the address carries. The shell's half (a value opening what it names) is match-day-online-shell.test.tsx;
// this is the seam between them, where a dropped param would compile, render and quietly leave a deep link opening nothing.
describe("Match Day online - the page hands the shell the address's board and round", () => {
  type Online = { focusBoardId?: string | null; focusRoundKey?: string | null; focusCourtId?: string | null };
  const shellProps = async (search: Record<string, string | string[] | undefined> = {}) => (await shellElement<Online>(search)).props;
  beforeEach(() => {
    h.frozen = false;
    h.canEdit = true;
    h.needs = [];
  });

  it("EMPTY CASE FIRST: no ?board= and no ?round= is none for both, and the shell is handed no online switch at all", async () => {
    const p = await shellProps();
    expect(p.focusBoardId).toBeNull();
    expect(p.focusRoundKey).toBeNull();
    expect("onlineEnabled" in p, "the flag is gone: nothing here can leave the online block off").toBe(false);
  });

  it("?board= and ?round= reach the shell as written, each in its own prop, beside ?court=", async () => {
    const p = await shellProps({ board: "fx-9", round: "stage-1:3", court: "c-1" });
    expect(p.focusBoardId).toBe("fx-9");
    expect(p.focusRoundKey).toBe("stage-1:3");
    expect(p.focusCourtId).toBe("c-1");
  });

  it("a repeated param (an array) is none, as ?court= is - the shell is never handed a list where it reads a string", async () => {
    const p = await shellProps({ board: ["a", "b"], round: ["x:1", "y:2"] });
    expect(p.focusBoardId).toBeNull();
    expect(p.focusRoundKey).toBeNull();
  });

  it("the dictionary the island is handed carries EVERY online key (picked by prefix, so a key outside `matchDay.` would quietly render raw), and a block drawn from it has no raw key", async () => {
    const picked = (await shellProps()) as unknown as { dict: Dict };
    const wanted = Object.keys(en as Dict).filter((k) => k.startsWith("matchDay.online.") || k.startsWith("matchDay.header.boards"));
    expect(wanted.length, "anti-vacuity: the keys of this task, counted from the dictionary itself").toBeGreaterThanOrEqual(27);
    for (const k of wanted) expect(picked.dict[k], k).toBe((en as Dict)[k]);
    // The three words a board row prints that live elsewhere in the dictionary (the sport-noun plural) are picked too.
    expect(picked.dict["matchDay.header.places.board.one"]).toBeDefined();
    const html = renderToStaticMarkup(
      <OnlineList
        rounds={[checkinRound("stage-1:3", { needs_decision: [earlier(2)] })]}
        selected={null}
        dict={picked.dict}
        locale="en"
        nowMs={NOW}
        onOpenRound={() => {}}
        onOpenBoard={() => {}}
      />,
    );
    expect(html).toContain('data-testid="md-round-row"');
    expect(html).not.toMatch(/matchDay\.[a-z]/);
  });

  // `t()` prints the KEY on a miss, so a key a row reads and the page does not pick is on the organiser's screen ("externalPlay.settle.wins", 24 Dec).
  // The keys are read off the code that draws from the picked dictionary, never typed here; who won a drawn match is said from a table.
  it("carries every key the online words and the Match Day components read from it", async () => {
    const picked = (await shellProps()) as unknown as { dict: Dict };
    const read = (dir: string) =>
      readdirSync(resolve(SRC, dir), { withFileTypes: true })
        .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
        .flatMap((e) => [...readFileSync(resolve(SRC, dir, e.name), "utf8").matchAll(/\b(?:t|plural)\((?:ctx\.)?dict,([^;\n]*)/g)])
        .flatMap(([, args]) => [...args!.matchAll(/"([A-Za-z]+(?:\.[A-Za-z_]+)+)"/g)].map(([, key]) => key!))
        .flatMap((key) => Object.keys(en as Dict).filter((k) => k === key || k === `${key}.one` || k === `${key}.other`));
    const online = read("lib/match-day");
    const drawn = read("components/v2/match-day");
    expect(Math.min(online.length, drawn.length), "anti-vacuity: both halves read keys").toBeGreaterThan(20);
    expect([...new Set([...online, ...drawn, ...Object.values(TIEBREAK_WON_KEY)])].filter((k) => picked.dict[k] !== (en as Dict)[k])).toEqual([]);
  });
});

// Start competition (owner-approved 2026-12-22): the banner beside the shell. How many it counts, and for whom, is
// lib/__tests__/start-competition.test.ts; this is the seam where the page hands it the facts it read.
describe("Start competition - the page offers the banner beside the shell", () => {
  const banners = async () => (await pageElements()).filter((el) => el.type === StartCompetitionBanner);
  beforeEach(() => {
    h.frozen = false;
    h.canEdit = true;
    h.divisions = [
      { id: "d-1", name: "Girls U14", status: "setup" },
      { id: "d-2", name: "Boys U14", status: "scheduled" },
      { id: "d-3", name: "Open", status: "active" },
    ];
  });
  afterEach(() => {
    h.divisions = [];
  });

  it("EMPTY CASE FIRST: a competition with no division offers no banner", async () => {
    h.divisions = [];
    expect(await banners()).toHaveLength(0);
  });

  it("an organiser is offered it, counting the divisions that have not started, and the shell is still there", async () => {
    const found = await banners();
    expect(found).toHaveLength(1);
    expect(found[0]!.props).toMatchObject({ competitionId: "comp-1", orgSlug: "riverside", compSlug: "summer-league", unstarted: 2 });
    await shellElement();
  });

  it("none on a billing-frozen competition (every start there is refused), and none for a view-only reader", async () => {
    h.frozen = true;
    expect(await banners(), "frozen").toHaveLength(0);
    h.frozen = false;
    h.canEdit = false;
    expect(await banners(), "view-only").toHaveLength(0);
  });
});
