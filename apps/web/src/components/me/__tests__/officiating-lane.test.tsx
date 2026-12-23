import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { OfficiatingLane } from "@/components/me/officiating-lane";
import { PendingInvites } from "@/components/me/pending-invites";
import { routes } from "@/lib/routes";
import type { MyBlackout, MyOfficiatingAssignment } from "@/server/usecases/me-officiating";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import { duty } from "./officiating-rows";

const en = enUi as Record<string, string>;
const fr = frUi as Record<string, string>;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
const apiV1 = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client-v1", () => ({ apiV1 }));

/** Sunday 27 December 2026, noon. */
const NOW = Date.parse("2026-12-27T12:00:00Z");
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  apiV1.mockReset();
});
afterEach(() => vi.useRealTimers());

interface Sent {
  assignments?: MyOfficiatingAssignment[];
  completed?: MyOfficiatingAssignment[];
  blackouts?: MyBlackout[];
  myAverage?: { average: number; count: number } | null;
}
const EMPTY = { assignments: [], completed: [], blackouts: [] };
function page(sent: Sent, locale?: "fr"): string {
  const lane = <OfficiatingLane {...EMPTY} {...sent} />;
  return renderToStaticMarkup(locale ? <DictProvider dict={{ ...en, ...fr } as never} locale={locale}>{lane}</DictProvider> : lane);
}
/** What a reader sees, tags out. */
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
/** One section of the tab, up to the next one. */
const section = (html: string, testId: string) => words(html.split(`data-testid="${testId}"`)[1]!.split("<section")[0]!);

// v11.1 follow-up: officials belong to multiple orgs, so /me must surface a
// "Pending invites" card EVEN WHEN the signed-in login has no linked
// officials row yet (a brand-new official's very first invite). The card is its
// own component above /me's tabs, apart from the lane; that it is on the page
// once, for somebody who officiates and somebody who does not, is
// app/me/__tests__/me-page-tabs.test.tsx's.
describe("PendingInvites (v11.1)", () => {
  const claim = { id: "c1", org_name: "Riverside Cup", official_name: "Priya Ref" };

  it("renders the pending-invites card, with none of the lane's assignments or blackouts", () => {
    const html = renderToStaticMarkup(<PendingInvites claims={[claim]} />);
    expect(html).toContain("Riverside Cup");
    expect(html).toContain("Priya Ref");
    expect(html).toMatch(/>\s*Accept\s*</);
    expect(html).not.toContain("No matches assigned to you yet.");
    expect(html).not.toContain("Days you can&#x27;t do");
  });

  it("renders nothing when no invite is waiting", () => {
    expect(renderToStaticMarkup(<PendingInvites claims={[]} />)).toBe("");
  });

  it("shows both the pending card AND the assignments/blackouts sections once linked", () => {
    const html = renderToStaticMarkup(
      <>
        <PendingInvites claims={[claim]} />
        <OfficiatingLane assignments={[]} completed={[]} blackouts={[]} />
      </>,
    );
    expect(html).toContain("Riverside Cup");
    expect(html).toContain("No matches assigned to you yet.");
  });
});

describe("OfficiatingLane: the tab in order", () => {
  const today = "2026-12-27T15:00:00Z";
  const names = (home_name: string, away_name: string) => ({ home_name, away_name });
  const sent: Sent = {
    assignments: [
      duty("next", today, "accepted", { ...names("Lions", "Tigers"), role_key: "scorer", court_name: "Court 2" }),
      duty("next", today, "accepted", { ...names("Lions", "Tigers"), role_key: "umpire", court_name: "Court 2" }),
      duty("w1", "2026-12-28T09:00:00Z", "pending", names("Bears", "Wolves")),
      duty("w2", "2026-12-28T10:00:00Z", "pending", names("Hawks", "Owls")),
      duty("w3", "2026-12-29T10:00:00Z", "accepted", { ...names("Rams", "Bulls"), role_key: "umpire" }),
      duty("w3", "2026-12-29T10:00:00Z", "pending", { ...names("Rams", "Bulls"), role_key: "scorer" }),
      duty("w4", "2026-12-29T11:00:00Z", "pending", names("Eagles", "Storks")),
      duty("yes", "2026-12-30T10:00:00Z", "accepted", names("Foxes", "Crows")),
      duty("no", "2026-12-31T10:00:00Z", "declined", names("Kites", "Swans")),
    ],
    completed: [
      duty("done", "2026-12-19T10:00:00Z", "accepted", {
        ...names("Falcons", "Doves"),
        role_key: "scorer",
        fixture_status: "decided",
        score: "2 — 1",
        report_status: "submitted",
      }),
      duty("done", "2026-12-19T10:00:00Z", "accepted", { ...names("Falcons", "Doves"), role_key: "umpire", fixture_status: "decided" }),
    ],
    blackouts: [
      { date: "2026-12-29", note: "Family day" },
      { date: "2026-12-30", note: null },
    ] as MyBlackout[],
    myAverage: { average: 4.6, count: 8 },
  };

  it("next, needs your answer, accepted, declined, days, finished, timetable; each with its own words", () => {
    const html = page(sent);
    const order = [
      "me-official-next",
      "me-official-waiting",
      "me-official-accepted",
      "me-official-declined",
      "me-official-blackouts",
      "me-official-finished",
    ].map((id) => html.indexOf(`data-testid="${id}"`));
    expect(order.every((at) => at > 0), "each section is on the page").toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html.indexOf('href="/api/v1/me/rota.pdf"')).toBeGreaterThan(order.at(-1)!);

    const next = section(html, "me-official-next");
    expect(next).toContain("Next, today");
    expect(next).toContain("Lions vs Tigers Scorer and umpire Summer, U11, Riverside Cup Score this match Match page");
    expect(html.match(/data-testid="me-official-card"/g), "one card for each match").toHaveLength(7);

    const waiting = section(html, "me-official-waiting");
    expect(waiting).toContain("Needs your answer (4) Monday 28 December Accept both");
    // One role answered already, on a day she blocked: both are said, and that day's two matches have no "Accept both".
    expect(waiting).toContain("Tuesday 29 December Rams vs Bulls Umpire and scorer Summer, U11, Riverside Cup Umpire accepted Scorer: no answer yet");
    expect(waiting).toContain("Tuesday 29 December is marked as a day you can't do. Decline, or remove that day. Match page Decline Accept");
    expect(waiting.match(/Accept both|Accept all/g)).toHaveLength(1);

    const accepted = section(html, "me-official-accepted");
    expect(accepted).toContain("Foxes vs Crows");
    expect(accepted).toContain("Wednesday 30 December is marked as a day you can't do. Ask the organiser to release you, or remove that day.");
    expect(accepted, "the next match is not repeated").not.toContain("Lions");
    expect(section(html, "me-official-declined")).toMatch(/Kites vs Swans .* Accept$/);

    const blocked = section(html, "me-official-blackouts");
    expect(blocked).toContain("Tue 29 Dec , Family day");
    expect(blocked).toContain("Wed 30 Dec");
    expect(html).toContain('aria-label="Remove Wednesday 30 December"');

    const finished = section(html, "me-official-finished");
    expect(finished).toContain("Finished Average mark 4.6 from 8 19 Dec Falcons vs Doves 2 — 1 Scorer and umpire");
    expect(finished, "each role keeps its own report").toContain("Scorer: Match report filed Umpire: File match report");
  });

  it("nothing at all: today's message, the days, and nothing else", () => {
    const html = page({});
    expect(words(html)).toMatch(/^No matches assigned to you yet\. Days you can't do Add a day/);
    expect(html).not.toContain("rota.pdf");
  });

  it("in French: the roles, the days and the join are French", () => {
    const text = words(page(sent, "fr"));
    expect(text).toContain("Lions contre Tigers Marqueur et arbitre");
    expect(text).toContain("lundi 28 décembre Accepter les deux");
    expect(text).toContain("Note moyenne 4,6 sur 8 notes");
  });
});

/** The lane with its cards mounted: `Days` holds no state, so it is opened in place. */
function mount(sent: Sent) {
  const open = (node: ReactNode): ReactElement[] =>
    walk(node).flatMap((el) =>
      typeof el.type === "function" && el.type.name === "Days" ? [el, ...open((el.type as (p: unknown) => ReactNode)(el.props))] : [el],
    );
  const lane = renderIsland(OfficiatingLane, { ...EMPTY, ...sent }, open);
  const parts = (name: string) => lane.tree().filter((el) => typeof el.type === "function" && el.type.name === name);
  return {
    lane,
    /** The fixtures of each section that is on the page, day by day. */
    sections: () =>
      Object.fromEntries(
        parts("Days")
          .map((el) => propsOf(el) as { id: string; groups: { matches: { fixture_id: string }[] }[] })
          .filter((p) => p.groups.length > 0)
          .map((p) => [p.id, p.groups.flatMap((g) => g.matches.map((m) => m.fixture_id))]),
      ),
    /** The first day on the page: driven, with what the lane hands it now, and as markup. */
    day: () => renderIsland(parts("Day")[0]!.type as (p: unknown) => ReactNode, propsOf(parts("Day")[0]!)),
    dayProps: () => propsOf(parts("Day")[0]!),
    dayHtml: () => renderToStaticMarkup(parts("Day")[0]!),
  };
}

describe("OfficiatingLane: answering", () => {
  /** The page's own focus, for the one thing the lane asks of it: a place to go when the pressed button is gone. */
  const focused: string[] = [];
  beforeEach(() => {
    focused.length = 0;
    const body = {};
    vi.stubGlobal("document", { body, activeElement: body, getElementById: (id: string) => ({ focus: () => focused.push(id) }) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("while a day is being accepted its matches cannot be answered, and a name goes once that match is accepted", async () => {
    let down = true;
    let release = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    apiV1.mockImplementation(async () => {
      await slow;
      if (down) throw new Error("no connection");
      return { response: "accepted" };
    });
    const at = (hour: string) => `2026-12-28T${hour}:00:00Z`;
    const { day, dayProps, dayHtml } = mount({
      assignments: [
        duty("a", at("09"), "pending", { home_name: "Lions", away_name: "Tigers" }),
        duty("b", at("10"), "pending", { home_name: "Bears", away_name: "Wolves" }),
      ],
    });
    const answers = () => {
      const buttons = dayHtml().match(/<button[^>]*>/g)!;
      return [buttons.length, buttons.filter((b) => b.includes("disabled")).length];
    };
    expect(answers(), "accept both, and two answers for each match").toEqual([5, 0]);

    const card = day();
    (propsOf(card.tree().find((el) => propsOf(el)["data-testid"] === "me-official-accept-all")!).onClick as () => void)();
    expect(answers()).toEqual([5, 5]);
    release();
    await vi.waitFor(() => expect(card.text()).toContain("Not accepted: Lions vs Tigers and Bears vs Wolves."));
    expect(answers()).toEqual([5, 0]);

    down = false;
    const props = dayProps() as { group: { matches: unknown[] }; send: (m: unknown[], answer: string) => Promise<unknown> };
    await props.send([props.group.matches[0]], "accepted");
    card.rerender(dayProps());
    expect(card.text()).toContain("Not accepted: Bears vs Wolves.");
  });

  it("accept all sends one answer for each match, keeps the ones that worked and names the one that did not", async () => {
    apiV1.mockImplementation(async (url: string) => {
      if (url.includes("/b/")) throw new Error("no connection");
      return { response: "accepted" };
    });
    const at = (hour: string) => `2026-12-28T${hour}:00:00Z`;
    const { lane, sections, day } = mount({
      assignments: [
        duty("a", at("09"), "pending"),
        duty("b", at("10"), "pending", { home_name: "Bears", away_name: "Wolves" }),
        duty("c", at("11"), "pending"),
      ],
    });
    expect(sections()).toEqual({ "me-official-waiting": ["a", "b", "c"] });

    const card = day();
    const button = card.tree().find((el) => propsOf(el)["data-testid"] === "me-official-accept-all")!;
    expect(textOf(button)).toBe("Accept all 3");
    (propsOf(button).onClick as () => void)();
    await vi.waitFor(() => expect(card.text()).toContain("Not accepted: Bears vs Wolves. Try again."));

    expect(apiV1.mock.calls).toEqual(
      ["a", "b", "c"].map((id) => [
        `/api/v1/me/fixtures/${id}/officiating-response`,
        { method: "PATCH", json: { response: "accepted", decline_reason: null } },
      ]),
    );
    // The first accepted match is now the next one, the other is under Accepted, and the one that failed still waits.
    expect(sections()).toEqual({ "me-official-waiting": ["b"], "me-official-accepted": ["c"] });
    const next = lane.tree().find((el) => typeof el.type === "function" && el.type.name === "NextCard")!;
    expect((propsOf(next).m as { fixture_id: string }).fixture_id).toBe("a");
    expect(focused, "the pressed button is gone; its section's heading is not").toEqual(["me-official-waiting"]);
  });
});

// Accepted officials have scoring rights on the fixture console, so their link goes to the full board; a person who has not accepted
// gets 404 there, so theirs goes to the public page.
describe("OfficiatingLane: where a match links to", () => {
  const board = routes.fixture("riverside", "summer", "u11", 1);
  const link = (row: MyOfficiatingAssignment, locale?: "fr") => {
    const card = page({ assignments: [row] }, locale).split('data-testid="me-official-card"')[1]!.split("<section")[0]!;
    return [...card.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]])[0] ?? null;
  };
  const on = (day: string, response: MyOfficiatingAssignment["response"], over = {}) => duty("fx1", `2026-12-${day}T15:00:00Z`, response, over);
  const publicPage = routes.publicFixture("riverside", "summer", "u11", "fx1");

  it("score on the day or in play, view while held, otherwise the match page", () => {
    const cases: [MyOfficiatingAssignment, string, string][] = [
      [on("27", "accepted"), board, en["me.off.score"]!],
      [on("26", "accepted", { fixture_status: "in_play" }), board, en["me.off.score"]!],
      [on("28", "accepted"), board, en["me.matchPage"]!],
      [on("27", "accepted", { fixture_status: "needs_decision" }), board, en["me.off.view"]!],
      [on("27", "pending"), publicPage, en["me.matchPage"]!],
    ];
    for (const [row, href, label] of cases) expect(link(row), `${row.response} ${row.fixture_status}`).toEqual([href, label]);
    expect(link(on("27", "pending", { competition_visibility: "private" })), "no public page").toBeNull();
    expect(link(on("28", "declined")), "a declined match").toBeNull();
    expect(link(on("27", "accepted", { fixture_status: "needs_decision" }), "fr")).toEqual([board, fr["me.off.view"]]);
  });

  it("a held match says so in the reader's words, in the dictionary's own case", () => {
    const held = on("27", "accepted", { fixture_status: "needs_decision" });
    for (const [html, word] of [
      [page({ assignments: [held] }), en["score.status.needs_decision"]],
      [page({ assignments: [held] }, "fr"), fr["score.status.needs_decision"]],
    ] as const) {
      expect(html).toMatch(new RegExp(`data-held="true" class="[^"]*\\bnormal-case\\b[^"]*">${word}<`));
    }
    expect(page({ assignments: [on("27", "accepted")] })).not.toContain('data-held="true"');
  });
});

describe("OfficiatingLane: finished matches", () => {
  const done = (over: Partial<MyOfficiatingAssignment>) => duty("fx1", "2026-12-19T10:00:00Z", over.response ?? "accepted", { fixture_status: "decided", ...over });

  it("a report belongs to an accepted role on a match that ended", () => {
    const cta = (over: Partial<MyOfficiatingAssignment>) => {
      const text = section(page({ completed: [done(over)] }), "me-official-finished");
      return [en["report.cta.file"]!, en["report.cta.draft"]!, en["report.cta.filed"]!].filter((label) => text.includes(label));
    };
    expect(cta({ report_status: null })).toEqual([en["report.cta.file"]]);
    expect(cta({ report_status: "submitted" })).toEqual([en["report.cta.filed"]]);
    expect(cta({ response: "declined" })).toEqual([]);
    expect(cta({ fixture_status: "cancelled" })).toEqual([]);
    expect(section(page({ completed: [done({ response: "declined" })] }), "me-official-finished")).toContain("Referee declined");
  });

  it("no average yet: says marks are being collected", () => {
    expect(section(page({ completed: [done({})], myAverage: null }), "me-official-finished")).toContain(en["marks.collecting"]);
  });

  it("without a score, the status is the dictionary's word", () => {
    const statuses = ["decided", "finalized", "abandoned", "forfeited", "cancelled"];
    for (const status of statuses) {
      const html = page({ completed: [done({ fixture_status: status })] }, "fr");
      expect(html, status).toMatch(new RegExp(`class="badge [^"]*\\bnormal-case\\b[^"]*">${fr[`score.status.${status}`]}<`));
    }
    expect(statuses).toHaveLength(5);
  });

  it("a score says how the match ended, unless it was simply played", () => {
    const text = (fixture_status: string) => section(page({ completed: [done({ fixture_status, score: "1 — 0" })] }), "me-official-finished");
    expect(text("abandoned")).toContain("Away FC 1 — 0 abandoned");
    expect(text("forfeited")).toContain("Away FC 1 — 0 forfeited");
    for (const played of ["decided", "finalized"]) expect(text(played)).toContain("Away FC 1 — 0 Referee");
  });

  it("two roles with one name in the reader's language: said once, and the report buttons are numbered", () => {
    const rows = [done({ role_key: "referee" }), done({ role_key: "umpire" })];
    const text = section(page({ completed: rows }, "fr"), "me-official-finished");
    expect(text).toContain("Arbitre Summer, U11");
    expect(text).toContain(`Arbitre 1: ${fr["report.cta.file"]} Arbitre 2: ${fr["report.cta.file"]}`);
  });

  it("five first, the rest behind a button", () => {
    const rows = Array.from({ length: 7 }, (_, i) => duty(`f${i}`, "2026-12-19T10:00:00Z", "accepted", { fixture_status: "decided" }));
    const html = page({ completed: rows });
    expect(html.match(/data-testid="me-official-finished-card"/g)).toHaveLength(5);
    expect(html).toContain("Show 2 more");
  });

  it("a side named in a seat she had left (ruling 116) carries the Withdrawn chip, and only that side", () => {
    const names = { home_name: "Charlie Gone", away_name: "Bears of Brockley", fixture_status: "forfeited" };
    const text = (over: Partial<MyOfficiatingAssignment>) => section(page({ completed: [done({ ...names, ...over })] }), "me-official-finished");
    expect(text({ home_withdrew: true })).toContain("Charlie Gone Withdrawn vs Bears of Brockley forfeited");
    expect(text({ away_withdrew: true })).toContain("Charlie Gone vs Bears of Brockley Withdrawn");
    expect(text({})).toContain("Charlie Gone vs Bears of Brockley forfeited");
  });
});

describe("OfficiatingLane: a side not known yet", () => {
  it("reads as its place in the draw, not TBD, waiting or finished", () => {
    const slots = {
      home_name: null,
      away_name: null,
      home_slot_label: { key: "slot.winner_group", params: { g: "A" } },
      away_slot_label: { key: "slot.runner_up_group", params: { g: "B" } },
    } as const;
    for (const sent of [
      { assignments: [duty("fx1", null, "pending", slots)] },
      { completed: [duty("fx1", null, "accepted", { ...slots, fixture_status: "cancelled" })] },
    ]) {
      expect(words(page(sent))).toContain("Winner of Group A vs Runner-up of Group B");
    }
  });
});
