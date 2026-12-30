// The organiser's fixture page on a phone (spec 2026-12-21, section 6): the pad's place holds the page's own score and one button,
// and the pad is full screen while the address says it is open. The fake server keeps a ledger and refuses a stale seq, and a toss
// after the Start, as the engine does, so the order of the writes is read from what it accepted.
// Sport: cricket, the first with a phone board and the one that asks before the start. Both hockeys ask nothing. Table tennis, with
// its board taken away here, stands for a sport without one. Chess has the one match that waits for a tie-break.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { foldMatchWithStoppage } from "@seazn/engine/core";
import { boardgame } from "@seazn/engine/sports/boardgame";
import { cricket } from "@seazn/engine/sports/cricket";
import { hockey } from "@seazn/engine/sports/hockey";
import { icehockey } from "@seazn/engine/sports/icehockey";
import { badminton, tabletennis, volleyball } from "@seazn/engine/sports/setbased";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { FixtureConsole, OPPORTUNISTIC_RESYNC_MS, READBACK_RETRY_MS, type SideInfo } from "@/components/v2/fixture-console";
import { NeedsDecisionBlock } from "@/components/v2/needs-decision";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { ScoringErrorBoundary } from "@/components/v2/scoring-error-boundary";
import { ActivityPanel } from "@/components/v2/scorepad/v3/activity";
import { OverPad } from "@/components/v2/scorepad/v3/phone/over-pad";
import { serveSlot } from "@/components/v2/scorepad/v3/skins/serve-pick";
import { ClosedPadGuard } from "@/components/v2/scorepad/v3/phone/tap-guard";
import { PhonePadDoor, type PhonePadDoorProps } from "@/components/v2/scorepad/v3/phone/phone-pad-door";
import type { PhoneHostProps } from "@/components/v2/scorepad/v3/phone/phone-shell";
import { PhoneViewLink } from "@/components/v2/scorepad/v3/phone/phone-view-link";
import type { PadPlace } from "@/components/v2/scorepad/v3/phone/use-pad-place";
import { refreshIsDone, refreshIsOwed } from "@/components/v2/scorepad/v3/phone/held-refresh";
import { PhoneStart, type PhoneStartProps } from "@/components/v2/scorepad/v3/phone/phone-start";
import { tossQuestion } from "@/components/v2/scorepad/v3/start-match-control";
import { StartConfirmDialog } from "@/components/v2/start-confirm-dialog";
import { ScheduleGateDialog } from "@/components/v2/board/schedule-gate-dialog";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import { PUBLISH_UNACKNOWLEDGED } from "@/lib/schedule-board";

/** `real`: the width and the address are read from `window`, by the product's own two hooks. */
const view = vi.hoisted(() => ({ real: false, mode: "phone" as "phone" | "wide" | "unknown", place: "page" as PadPlace, toPad: vi.fn(), toStart: vi.fn(), toPage: vi.fn(), refresh: () => {} }));
// Every sport has a phone board. One without it, as a new sport comes, is table tennis with its board taken away.
vi.mock("@/components/v2/scorepad/v3/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/v2/scorepad/v3/registry")>();
  return { ...actual, hasPhoneBoard: (key: string) => key !== "tabletennis" && actual.hasPhoneBoard(key) };
});
vi.mock("@/components/v2/scorepad/v3/phone/use-phone-pad", async (importOriginal) => {
  const { usePhonePad } = await importOriginal<typeof import("@/components/v2/scorepad/v3/phone/use-phone-pad")>();
  return { usePhonePad: () => (view.real ? usePhonePad : () => view.mode)() };
});
vi.mock("@/components/v2/scorepad/v3/phone/use-pad-place", async (importOriginal) => {
  const { usePadPlace, padIsOpen, ...rest } = await importOriginal<typeof import("@/components/v2/scorepad/v3/phone/use-pad-place")>();
  return {
    ...rest,
    usePadPlace: (unsaid: PadPlace) => (view.real ? usePadPlace : () => ({ place: view.place, toPad: view.toPad, toStart: view.toStart, toPage: view.toPage }))(unsaid),
    padIsOpen: () => (view.real ? padIsOpen() : view.place !== "page"),
  };
});
const ROUTER = vi.hoisted(() => ({ refresh: () => {}, push: () => {} }));
ROUTER.refresh = () => view.refresh();
vi.mock("next/navigation", () => ({ useRouter: () => ROUTER }));

const server = vi.hoisted(() => ({
  ledger: [] as { id: string; seq: number; type: string; payload: unknown; recorded_at: string; recorded_by: string | null; device_link_id: null; voids_event_id: string | null }[],
  asked: [] as string[],
  loseReads: false,
  /** Reads never answer; they end only when their time limit aborts them. */
  hangReads: false,
  /** How many reads of the match were answered. */
  read: 0,
  /** Refuse the next write of this type. */
  refuse: null as string | null,
  /** The refusal's code. */
  refuseCode: "DIVISION_NOT_STARTED",
  /** False: nobody has started the division, so the server takes no entry for its matches. */
  divisionOpen: true,
  outcome: null as unknown,
  /** Somebody made the result final. */
  finalized: false,
  /** The next read of the match is answered with this older place in its ledger: a newer read has been shown meanwhile. */
  oldSeqOnce: null as number | null,
}));
const has = (type: string) => server.ledger.some((e) => e.type === type && !server.ledger.some(({ voids_event_id }) => voids_event_id === e.id));
const HEADLINE = "12/1 (2.3) — 0/0 (0)";
const stateNow = () => ({
  status: server.finalized ? "finalized" : server.outcome !== null ? "decided" : has("core.start") ? "in_play" : "scheduled",
  last_seq: server.ledger.length,
  summary: { headline: has("cricket.ball") ? HEADLINE : "— — —" },
  state: server.ledger.length === 0 ? null : { phase: has("core.start") ? "live" : "pre", tossTaken: has("cricket.toss"), innings: has("cricket.ball") ? [{}] : [] },
  outcome: server.outcome,
});
const accept = (type: string, payload: unknown = {}) =>
  void server.ledger.push({ id: `ev-${server.ledger.length + 1}`, seq: server.ledger.length + 1, type, payload, recorded_at: "2026-12-22T10:00:00.000Z", recorded_by: "u1", device_link_id: null, voids_event_id: (payload as { event_id?: string }).event_id ?? null });

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; signal?: AbortSignal; json?: { type: string; payload: unknown; expected_seq: number } }) => {
      if (options?.method !== "POST") {
        if (server.loseReads) throw new TypeError("Failed to fetch");
        if (server.hangReads) await new Promise((_, no) => options?.signal?.addEventListener("abort", () => no(new Error("timed out"))));
        if (url.includes("/events")) return [...server.ledger];
        server.read += 1;
        const old = server.oldSeqOnce;
        server.oldSeqOnce = null;
        return old === null ? stateNow() : { ...stateNow(), last_seq: old };
      }
      const { type, payload, expected_seq } = url.includes("/divisions/") ? { type: "division.start", payload: {}, expected_seq: 0 } : options.json!;
      server.asked.push(type);
      if (server.refuse === type) {
        server.refuse = null;
        throw new actual.ApiV1Error("refused", 422, server.refuseCode);
      }
      if (type === "division.start") {
        server.divisionOpen = true;
        return { generated: 0 };
      }
      if (!server.divisionOpen) throw new actual.ApiV1Error("closed", 422, "WRONG_PHASE");
      if (expected_seq !== server.ledger.length) throw new actual.ApiV1Error("stale", 409, "SEQ_CONFLICT");
      if (type === "cricket.toss" && has("core.start")) throw new actual.ApiV1Error("late", 422, "WRONG_PHASE");
      accept(type, payload);
      return {};
    }),
  };
});

type ConsoleProps = Parameters<typeof FixtureConsole>[0];
type Module = typeof cricket | typeof hockey | typeof icehockey | typeof badminton | typeof tabletennis | typeof volleyball | typeof boardgame;
const side = (id: string, name: string): SideInfo => ({ id, name, members: [], lineup: [] });
function props(over: Partial<ConsoleProps> = {}, module: Module = cricket): ConsoleProps {
  const config = module.configSchema.parse(Object.values(module.variants)[0]);
  return {
    fixture: { id: "f1", status: stateNow().status, scheduled_at: null, venue_name: "Oval", court_name: "Court 2", round_no: 3 },
    sport: { key: module.key, config: {}, scorerLabel: "Scorer", positionGroups: [], roles: [], lineupSize: 11, benchMax: 4 },
    home: side("H", "Riverside"),
    away: side("A", "Summit"),
    initialState: stateNow(),
    initialEvents: [...server.ledger],
    canEdit: true,
    canOrganise: true,
    stageKind: "league",
    viewerPlan: "community",
    scorePadV2: {
      moduleVersion: module.version,
      resolvedConfig: config,
      initialEvents: [],
      entitlements: {},
      stageKind: "league",
      identity: { recordedBy: "u1", deviceLinkId: null },
      divisionId: "d1",
    },
    ...over,
  };
}

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
function open(over: Partial<ConsoleProps> = {}, module: Module = cricket, arrives: Parameters<typeof renderIsland>[3] = {}) {
  const base = props(over, module);
  const island = renderIsland(FixtureConsole, base, walk, arrives);
  const find = (type: unknown): ReactElement | undefined => island.tree().find((el) => el.type === type);
  const section = () => island.tree().find((el) => propsOf(el)["data-role"] === "console-scoring");
  return {
    island,
    again: () => island.rerender(base),
    section,
    door: () => find(PhonePadDoor)?.props as PhonePadDoorProps | undefined,
    /** Once the match has started the pad draws it, in its own place. */
    start: () => {
      const pad = find(ScorePad);
      const inPad = pad && (propsOf(pad).phone as PhoneHostProps | undefined)?.closed?.(null);
      return (find(PhoneStart) ?? walk(inPad).find((el) => el.type === PhoneStart))?.props as PhoneStartProps | undefined;
    },
    pad: () => find(ScorePad),
    phone: () => propsOf(find(ScorePad)!).phone as PhoneHostProps | undefined,
    startButton: () => island.tree().find((el) => propsOf(el)["data-testid"] === "score-start-match"),
    /** The pad's place among the section's children: React keeps a component only while it stays in the same one. */
    padSlot: () => (propsOf(section()!).children as ReactNode[]).findIndex((child) => walk(child).some((el) => el.type === ScorePad)),
    answer: (id: string) => {
      const screen = find(PhoneStart)!.props as PhoneStartProps;
      const { spec } = tossQuestion(screen.start, screen.home, screen.away, (key) => key);
      screen.start.choose(spec.chips.find((chip) => chip.id === id)!);
    },
    /** What is on the page, for "nothing is different": every element, its class and its test id, in order. */
    shape: () => island.tree().map((el) => [typeof el.type === "string" ? el.type : ((el.type as { name?: string }).name ?? "?"), propsOf(el).className, propsOf(el)["data-testid"], propsOf(el)["data-role"]].join("|")),
  };
}
const accepted = () => server.ledger.map((e) => e.type);

beforeEach(() => {
  view.real = false;
  view.mode = "phone";
  view.place = "page";
  for (const go of [view.toPad, view.toStart, view.toPage]) go.mockReset();
  server.ledger = [];
  server.asked = [];
  server.loseReads = false;
  server.hangReads = false;
  server.refuse = null;
  server.refuseCode = "DIVISION_NOT_STARTED";
  server.divisionOpen = true;
  vi.useRealTimers();
  server.outcome = null;
  server.finalized = false;
  server.oldSeqOnce = null;
  server.read = 0;
  refreshIsDone("f1");
});

describe("closed, on a phone", () => {
  it("the pad's place is the page's own score and Score; the pad is there, drawing nothing, and the rest of the page stays", () => {
    accept("core.start");
    accept("cricket.ball");
    const page = open();
    expect(page.door()).toMatchObject({ score: HEADLINE, label: en["runsheet.action.score"] });
    expect(page.phone()).toMatchObject({ open: false });
    expect(page.start()).toBeUndefined();
    const roles = page.island.tree().map((el) => propsOf(el)["data-role"]);
    expect(roles).toContain("console-panel-bar");
    expect(page.island.tree().some((el) => el.type === ActivityPanel)).toBe(true);
    page.door()!.onOpen();
    expect(view.toPad).toHaveBeenCalledTimes(1);
  });

  it("with no ball bowled there is no score to show, and before the start the button says Start match and sends nothing", () => {
    const page = open();
    expect(page.door()).toMatchObject({ score: null, label: en["score.startMatch"] });
    expect(page.startButton(), "one Start, not two").toBeUndefined();
    page.door()!.onOpen();
    expect(view.toStart).toHaveBeenCalledTimes(1);
    expect(server.asked).toEqual([]);
    accept("core.start");
    expect(open().door()).toMatchObject({ score: null, label: en["runsheet.action.score"] });
  });

  it("the match is started on another phone while this one shows the page: the page stays", async () => {
    const page = open();
    accept("core.start");
    (propsOf(page.pad()!).onEvents as () => void)();
    await settle();
    expect(page.door(), "premise: this page knows").toMatchObject({ label: en["runsheet.action.score"] });
    expect(view.toPad).not.toHaveBeenCalled();
  });

  it("the score beside Score is the pad's, a tap it still holds included, and the page's own once the page has read past the pad", () => {
    accept("core.start");
    accept("cricket.ball");
    const page = open();
    const report = propsOf(page.pad()!).onStateChange as (state: unknown, summary: unknown, tip: number) => void;
    report(null, { headline: "16/1 (2.4) — 0/0 (0)" }, 3);
    expect(page.door()!.score, "a ball held on this phone").toBe("16/1 (2.4) — 0/0 (0)");
    report(null, { headline: "0/0 (0.1) — 0/0 (0)" }, 1);
    expect(page.door()!.score, "a pad that hears nothing more").toBe(HEADLINE);
  });

  it("a decided match can be opened again to see its result", () => {
    accept("core.start");
    accept("cricket.ball");
    server.outcome = { kind: "win", winner: "H" };
    const page = open();
    expect(page.island.tree().some((el) => propsOf(el)["data-testid"] === "console-decided-line")).toBe(true);
    expect(page.door()).toMatchObject({ score: HEADLINE, label: "View score" });
    view.place = "pad";
    page.again();
    expect(page.phone()).toMatchObject({ open: true });
  });

  it("a drawn knockout game: Record the tie-break opens the pad, where its key is; from 768 up it presses the tile on the page", () => {
    const cfg = boardgame.configSchema.parse({ tiebreak: true });
    const drawn = [{ type: "core.start", payload: {} }, { type: "boardgame.result", payload: { winner: null, method: "agreement" } }];
    const { state } = foldMatchWithStoppage(boardgame, cfg, defaultLineupPair(boardgame.positions), drawn.map((entry, i) => makeEnvelope(i + 1, entry)), {});
    const press = () => {
      const base = props({}, boardgame);
      const page = open({ stageKind: "knockout", initialState: { ...stateNow(), status: "in_play", last_seq: 2, state }, scorePadV2: { ...base.scorePadV2!, resolvedConfig: cfg, stageKind: "knockout" } }, boardgame);
      const box = renderIsland(NeedsDecisionBlock, page.island.tree().find((el) => el.type === NeedsDecisionBlock)!.props as Parameters<typeof NeedsDecisionBlock>[0]);
      (propsOf(box.tree().find((el) => propsOf(el)["data-testid"] === "tiebreak-open")!).onClick as () => void)();
      box.unmount();
      page.island.unmount();
    };
    const tile = { scrollIntoView: vi.fn(), click: vi.fn() };
    vi.stubGlobal("document", { querySelector: () => ({ scrollIntoView: vi.fn(), querySelector: () => tile }) });
    try {
      press();
      expect([view.toPad.mock.calls.length, tile.click.mock.calls.length]).toEqual([1, 0]);
      view.mode = "wide";
      press();
      expect([view.toPad.mock.calls.length, tile.click.mock.calls.length]).toEqual([1, 1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("open, on a phone", () => {
  it("Start, the toss, then the Start; the pad takes the frame over, never two at once, and it was mounted all along", async () => {
    view.place = "pad";
    const page = open();
    expect(page.phone(), "one frame: the start screen's").toMatchObject({ open: false });
    const slot = page.padSlot();
    expect(slot).toBeGreaterThanOrEqual(0);
    page.start()!.onBack!();
    expect(view.toPage, "its Back is the match page").toHaveBeenCalledTimes(1);
    expect(walk(page.start()!.card).map(textOf).join("\n")).toContain("Court 2");

    page.start()!.start.press();
    page.answer("away");
    expect(server.asked).toEqual([]);
    page.answer("bowl");
    await settle();
    expect(accepted()).toEqual(["cricket.toss", "core.start"]);
    expect(page.start()).toBeUndefined();
    expect(page.phone()).toMatchObject({ open: true, onBack: view.toStart });
    expect(page.padSlot()).toBe(slot);
    view.place = "page";
    page.again();
    expect(page.phone()).toMatchObject({ open: false });
    expect(page.padSlot(), "closed: still mounted, with its queue").toBe(slot);
  });

  it("volleyball: Start asks who serves first, the Start alone goes out, and the pad gets the answer, also after a look at the match page", async () => {
    view.place = "pad";
    const page = open({}, volleyball);
    page.start()!.start.press();
    expect(page.start()!.start.kind).toBe("serve");
    expect(server.asked, "nothing goes out before the answer").toEqual([]);
    page.answer("away");
    await settle();
    expect(accepted()).toEqual(["core.start"]);
    expect(page.phone()).toMatchObject({ open: true, picks: { [serveSlot(1, 0, 0)]: "away" } });
    view.place = "page";
    page.again();
    expect(page.phone()!.picks).toEqual({ [serveSlot(1, 0, 0)]: "away" });
  });

  it.each([
    { name: "field hockey", module: hockey, rules: "4 quarters of 15 min" },
    { name: "ice hockey", module: icehockey, rules: "3 periods of 20 min" },
  ])("$name: where the match belongs, its rules and a Start that asks nothing; then the pad, whose Back is the start screen with Continue scoring", async ({ module, rules }) => {
    view.place = "pad";
    const place = ["Cup", "Open", "Group A · Round 1 · Match 4"];
    const page = open({ fixture: { ...props().fixture, place }, rulesLine: rules }, module);
    const before = page.start()!;
    expect(before).toMatchObject({ stage: "before", place, sportKey: module.key });
    const facts = walk(before.card).filter((el) => el.type === "dt" || el.type === "dd").map(textOf);
    expect(facts[facts.indexOf("Match rules") + 1]).toBe(rules);
    before.start.press();
    expect(page.start()!.start.asking, "no toss").toBe(false);
    await settle();
    expect(accepted()).toEqual(["core.start"]);
    expect(page.phone()).toMatchObject({ open: true, onBack: view.toStart });
    view.place = "start";
    page.again();
    expect(page.phone(), "the pad is still there, with its queue").toMatchObject({ open: false });
    expect(page.start()).toMatchObject({ stage: "live", result: null, place });
    expect(renderIsland(PhoneStart, page.start()!).tree().filter((el) => el.type === "button").map(textOf)).toEqual(["Continue scoring"]);
    await settle();
    expect(server.asked).toEqual(["core.start"]);
  });

  it("the toss and the Start are saved but the read after them hangs: it says it is busy, then that they are saved, and Start goes on", async () => {
    vi.useFakeTimers();
    view.place = "pad";
    const page = open();
    page.start()!.start.press();
    page.answer("home");
    server.hangReads = true;
    page.answer("bat");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(accepted()).toEqual(["cricket.toss", "core.start"]);
    expect(page.start()!.start.sending).toBe(true);
    await vi.advanceTimersByTimeAsync(OPPORTUNISTIC_RESYNC_MS);
    expect(page.start()!.start).toMatchObject({ sending: false, asking: false });
    expect(textOf(page.start()!.notice)).toContain(en["score.savedNotRefreshed"]);

    page.start()!.start.press();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(page.start()!.start.sending, "a hanging read has a limit too, and says it is busy").toBe(true);
    await vi.advanceTimersByTimeAsync(OPPORTUNISTIC_RESYNC_MS);
    expect(page.start()!.start.sending).toBe(false);
    expect(textOf(page.start()!.notice)).toContain(en["device.failed"]);

    server.hangReads = false;
    page.start()!.start.press();
    await vi.advanceTimersByTimeAsync(0);
    expect(accepted(), "nothing is sent twice").toEqual(["cricket.toss", "core.start"]);
    expect(page.phone()).toMatchObject({ open: true });
  });

  it("the toss is saved but the read after it is lost: the next Start reads the match first and asks nothing twice", async () => {
    vi.useFakeTimers();
    view.place = "pad";
    const page = open();
    page.start()!.start.press();
    page.answer("home");
    server.loseReads = true;
    server.refuse = "core.start";
    page.answer("bat");
    await vi.advanceTimersByTimeAsync(0);
    expect(accepted()).toEqual(["cricket.toss"]);
    page.start()!.start.press();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(page.start()!.start.asking, "nothing could be read").toBe(false);
    expect(textOf(page.start()!.notice).length, "and it says so").toBeGreaterThan(0);
    server.loseReads = false;
    page.start()!.start.press();
    await vi.advanceTimersByTimeAsync(0);
    expect(accepted()).toEqual(["cricket.toss", "core.start"]);
    expect(page.phone()).toMatchObject({ open: true });
  });

  it("a Start whose read is overtaken by a newer one reads again and goes on, instead of doing nothing", async () => {
    vi.useFakeTimers();
    view.place = "pad";
    accept("core.start");
    accept("core.void", { event_id: "ev-1" }); // so that there is an older place in the ledger to answer with
    const page = open();
    page.start()!.start.press();
    page.answer("home");
    server.loseReads = true;
    server.refuse = "core.start";
    page.answer("bat");
    await vi.advanceTimersByTimeAsync(0);
    expect(accepted().slice(2), "premise: the toss is saved, the Start is not, and the read after them is lost").toEqual(["cricket.toss"]);
    server.loseReads = false;
    server.oldSeqOnce = 1;
    const read = server.read;
    page.start()!.start.press();
    await vi.advanceTimersByTimeAsync(0);
    expect([server.read - read, accepted().length], "premise: read once, too old to show").toEqual([1, 3]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(accepted().slice(2)).toEqual(["cricket.toss", "core.start"]);
  });

  it("the pad's way to the lineup closes the pad first, and the panel opens on the page it is part of", () => {
    accept("core.start");
    view.place = "pad";
    const page = open();
    const lineupOpen = () => page.island.tree().some((el) => propsOf(el).panel === "lineup" && propsOf(el).hidden === false);
    expect(lineupOpen()).toBe(false);
    (propsOf(page.pad()!).onOpenLineup as () => void)();
    expect(view.toPage).toHaveBeenCalledTimes(1);
    expect(lineupOpen(), "not under the open pad").toBe(false);
    view.place = "page";
    page.again();
    expect(lineupOpen()).toBe(true);
  });

  it("opening moves the focus to the section, unless a question that came up with the pad already has it", () => {
    const moves = ["the page", '[data-role="console-scoring"]', '[aria-modal="true"]'].map((around) => {
      view.place = "page";
      const page = open();
      const focus = vi.fn();
      const activeElement = { closest: (wanted: string) => (wanted.split(", ").includes(around) ? {} : null) };
      (propsOf(page.section()!).ref as { current: unknown }).current = { focus, ownerDocument: { activeElement } };
      view.place = "pad";
      page.again();
      return focus.mock.calls.length;
    });
    expect(moves).toEqual([1, 0, 0]);
  });

  it("a step between the pad and the start screen keeps the focus in the section, once for each", () => {
    accept("core.start");
    view.place = "pad";
    const page = open();
    const focus = vi.fn();
    (propsOf(page.section()!).ref as { current: unknown }).current = { focus, ownerDocument: { activeElement: null } };
    for (const [place, times] of [["start", 1], ["start", 1], ["pad", 2]] as const) {
      view.place = place;
      page.again();
      expect(focus, place).toHaveBeenCalledTimes(times);
    }
  });

  it("the page itself never takes the focus: not when it loads, nor when what it offers changes", () => {
    const page = open();
    const focus = vi.fn();
    (page.door()!.buttonRef as { current: unknown }).current = { focus };
    page.island.rerender({ ...props(), canEdit: false });
    expect(focus).not.toHaveBeenCalled();
  });

  it("the section around the frame is never hidden, whatever the match's state", () => {
    let checked = 0;
    for (const [started, decided] of [[false, false], [true, false], [true, true]] as const) {
      server.ledger = [];
      if (started) accept("core.start");
      server.outcome = decided ? { kind: "win", winner: "H" } : null;
      view.place = "pad";
      expect(String(propsOf(open().section()!).className)).not.toMatch(/(^|\s)(max-md:)?(hidden|invisible)(\s|$)/);
      checked += 1;
    }
    expect(checked).toBe(3);
  });

  it("a pad that crashes gives today's page back", () => {
    accept("core.start");
    view.place = "pad";
    const page = open();
    const boundary = page.island.tree().find((el) => el.type === ScoringErrorBoundary)!;
    (propsOf(boundary).onCrash as () => void)();
    expect(page.phone()).toBeUndefined();
    expect(page.door()).toBeUndefined();
    expect(page.island.tree().some((el) => el.type === ScoringErrorBoundary), "its reload is on the page").toBe(true);
  });
});

describe("the start screen, with what the page knows", () => {
  it("says where the match belongs, as the page has it; the match details too", () => {
    view.place = "pad";
    const place = ["Cup", "Open", "Knockout · Final · Match 7"];
    const fixture = { ...props().fixture, place };
    expect(open({ fixture }).start()!.place).toEqual(place);
    accept("core.start");
    expect(walk(open({ fixture }).phone()!.details).filter((el) => el.type === "p").map(textOf)).toEqual(place);
  });

  it("the pad gets the division, so it opens at the level last picked in it", () => {
    accept("core.start");
    view.place = "pad";
    expect(propsOf(open().pad()!).divisionId).toBe("d1");
  });
});

describe("the match rules, among what the phone pad says of the match", () => {
  /** The longest line the server composes for cricket, in French: a Hundred knockout with a super over that may stay level. */
  const LONGEST = "100 balles par équipe, max. 20 balles par lanceur, super over, si l'égalité persiste, l'organisateur tranche";
  const pairs = (node: ReactNode) => {
    const facts = walk(node).filter((el) => el.type === "dt" || el.type === "dd");
    return facts.flatMap((el, at) => (el.type === "dt" && textOf(el) === en["rulesStrip.format"] ? [facts[at + 1]!] : []));
  };
  const rule = (node: ReactNode) => pairs(node).map(textOf);

  it("the line the page has, whole, before the Start and in the match details", () => {
    view.place = "pad";
    const start = pairs(open({ rulesLine: LONGEST }).start()!.card);
    expect(start.map(textOf)).toEqual([LONGEST]);
    expect(String(propsOf(start[0]!).className), "it wraps, and is never cut").not.toMatch(/truncate|line-clamp|overflow-hidden/);
    accept("core.start");
    expect(rule(open({ rulesLine: LONGEST }).phone()!.details)).toEqual([LONGEST]);
  });

  it("a match the server has no line for has no row", () => {
    view.place = "pad";
    let checked = 0;
    for (const rulesLine of [undefined, null, ""]) {
      server.ledger = [];
      const card = open({ rulesLine }).start()!.card;
      expect(rule(card), String(rulesLine)).toEqual([]);
      expect(walk(card).map(textOf).join("\n"), "the other facts stay").toContain("Court 2");
      accept("core.start");
      expect(rule(open({ rulesLine }).phone()!.details), String(rulesLine)).toEqual([]);
      checked += 1;
    }
    expect(checked).toBe(3);
  });

  it("a correction the pad has followed takes the line's place, until the page brings one as new", () => {
    accept("core.start");
    view.place = "pad";
    const base = props({ rulesLine: "20 overs a side" });
    const at = (rulesVersion: number, rulesLine: string) => ({ ...base, rulesLine, scorePadV2: { ...base.scorePadV2!, rulesVersion } });
    const island = renderIsland(FixtureConsole, at(1, "20 overs a side"), walk);
    const pad = () => propsOf(island.tree().find((el) => el.type === ScorePad)!);
    const said = () => rule((pad().phone as PhoneHostProps).details);
    const correct = (version: number, line: string | null) => (pad().onRulesChanged as (version: number, line: string | null) => void)(version, line);
    expect(said()).toEqual(["20 overs a side"]);
    correct(2, "10 overs a side");
    expect(said()).toEqual(["10 overs a side"]);
    correct(3, null);
    expect(said(), "corrected to rules the server has no words for: the old words would be wrong").toEqual([]);
    correct(2, "10 overs a side");
    expect(said(), "a slow answer about an older correction").toEqual([]);
    island.rerender(at(3, "5 overs a side"));
    expect(said()).toEqual(["5 overs a side"]);
  });

  it("from 768 up the page is the same with it as without it", () => {
    view.mode = "wide";
    let checked = 0;
    for (const started of [false, true]) {
      server.ledger = [];
      if (started) accept("core.start");
      expect(open({ rulesLine: LONGEST }).shape()).toEqual(open().shape());
      expect(rule(open({ rulesLine: LONGEST }).island.tree())).toEqual([]);
      checked += 1;
    }
    expect(checked).toBe(2);
  });
});

// Owner ruling 2026-12-22: Start match in a division nobody has started asks the division's own Start confirmation first.
describe("in a division nobody has started", () => {
  const divisionStart = { divisionId: "d1", entrantsLine: "closes" as const, competitionPromotes: false, unlistedDraft: false, settingsHref: "/settings", board: [], entrantNames: {} };
  const over = (page: ReturnType<typeof open>) => propsOf(page.island.tree().find((el) => el.type === OverPad)!) as { up: boolean; dialog: string | null; onOutside: () => void; children: ReactNode };
  const gate = (page: ReturnType<typeof open>) => propsOf(page.island.tree().find((el) => el.type === ScheduleGateDialog)!) as { gate: unknown };
  const confirmation = (page: ReturnType<typeof open>) => propsOf(page.island.tree().find((el) => el.type === StartConfirmDialog)!) as { open: boolean; onConfirm: () => void; onCancel: () => void };
  beforeEach(() => {
    server.divisionOpen = false;
    view.place = "pad";
  });

  it("Start asks for the division over the pad; Cancel sends nothing; confirmed, the division starts, then the toss is asked, then the match starts", async () => {
    const page = open({ divisionStart });
    expect(confirmation(page).open).toBe(false);
    page.start()!.start.press();
    expect(confirmation(page).open).toBe(true);
    expect(over(page).up, "the page is out of reach behind the pad").toBe(true);
    expect(walk(over(page).children).some((el) => el.type === StartConfirmDialog)).toBe(true);
    confirmation(page).onCancel();
    expect(confirmation(page).open).toBe(false);
    expect(page.start()!.start).toMatchObject({ asking: false, sending: false });
    expect(server.asked).toEqual([]);

    page.start()!.start.press();
    confirmation(page).onConfirm();
    expect(page.start()!.start.sending, "it says that it is starting").toBe(true);
    await settle();
    expect(server.asked).toEqual(["division.start"]);
    expect(page.start()!.start).toMatchObject({ asking: true, sending: false });
    page.answer("home");
    page.answer("bat");
    await settle();
    expect(accepted()).toEqual(["cricket.toss", "core.start"]);
    expect(page.phone()).toMatchObject({ open: true });
  });

  it("a division that may not start says why on the pad's own screen, and the match is not started", async () => {
    const page = open({ divisionStart });
    expect(page.start()!.notice).toBeNull();
    server.refuse = "division.start";
    page.start()!.start.press();
    confirmation(page).onConfirm();
    await settle();
    expect(textOf(page.start()!.notice)).toContain("refused");
    expect(page.start()!.start).toMatchObject({ asking: false, sending: false });
    expect(server.asked).toEqual(["division.start"]);
  });

  it("closed, the page's dialogs are where they always were", () => {
    view.place = "page";
    expect(over(open({ divisionStart })).up).toBe(false);
  });

  it("the taps are taken as the confirmation and the publish gate open and close, so a double tap answers neither", async () => {
    const page = open({ divisionStart });
    expect(over(page).dialog).toBeNull();
    page.start()!.start.press();
    const confirm = over(page).dialog;
    expect(confirm).not.toBeNull();
    over(page).onOutside();
    expect(confirmation(page).open, "a tap beside it").toBe(false);
    expect(over(page).dialog).toBeNull();
    page.start()!.start.press();
    server.refuse = "division.start";
    server.refuseCode = PUBLISH_UNACKNOWLEDGED;
    confirmation(page).onConfirm();
    await settle();
    expect(gate(page).gate).not.toBeNull();
    expect([null, confirm]).not.toContain(over(page).dialog);
    over(page).onOutside();
    expect(gate(page).gate).toBeNull();
    expect(over(page).dialog).toBeNull();
  });

  it("the phone turned on its side and back: the confirmation stays, and starts the division", async () => {
    const page = open({ divisionStart });
    page.start()!.start.press();
    view.mode = "wide";
    page.again();
    expect([confirmation(page).open, over(page).up]).toEqual([true, false]);
    view.mode = "phone";
    page.again();
    expect([confirmation(page).open, over(page).up]).toEqual([true, true]);
    confirmation(page).onConfirm();
    await settle();
    expect(server.asked).toEqual(["division.start"]);
    expect(page.start()!.start.asking).toBe(true);
  });

  it("the pad closed with the confirmation open: that is closed too, nothing is started, and the pad opens again on Start", async () => {
    let checked = 0;
    // Back while the phone is on its side is the same Back.
    for (const mode of ["phone", "wide"] as const) {
      view.mode = "phone";
      view.place = "pad";
      const page = open({ divisionStart });
      page.start()!.start.press();
      view.mode = mode;
      page.again();
      expect(confirmation(page).open, mode).toBe(true);
      view.place = "page";
      page.again();
      expect(confirmation(page).open, mode).toBe(false);
      view.mode = "phone";
      view.place = "pad";
      page.again();
      await settle();
      expect(confirmation(page).open, mode).toBe(false);
      expect(page.start()!.start, mode).toMatchObject({ asking: false, sending: false });
      checked += 1;
    }
    expect(checked).toBe(2);
    expect(server.asked).toEqual([]);
  });

  it("the pad closed with the publish gate open: that is closed too", async () => {
    server.refuse = "division.start";
    server.refuseCode = PUBLISH_UNACKNOWLEDGED;
    const page = open({ divisionStart });
    page.start()!.start.press();
    confirmation(page).onConfirm();
    await settle();
    expect(gate(page).gate).not.toBeNull();
    view.place = "page";
    page.again();
    expect(gate(page).gate).toBeNull();
    expect(server.asked).toEqual(["division.start"]);
  });

  it("the pad closed while the division start is on its way: the page says why it was refused", async () => {
    server.refuse = "division.start";
    const page = open({ divisionStart });
    page.start()!.start.press();
    confirmation(page).onConfirm();
    view.place = "page";
    page.again();
    await settle();
    expect(page.door()).toMatchObject({ label: en["score.startMatch"] });
    expect(walk(propsOf(page.section()!).children as ReactNode).filter((el) => propsOf(el).role === "alert").map(textOf).join()).toContain("refused");
  });
});

describe("the way back", () => {
  inAWindow();

  it("the pad's Back is the start screen, its Back is the match page, and each has one tap to the pad; nothing is started again", async () => {
    accept("core.start");
    const win = openWindow(390, PAGE);
    const page = await arrive(badminton, LINK);
    page.door()!.onOpen();
    expect(page.phone()).toMatchObject({ open: true });
    const slot = page.padSlot();
    page.phone()!.onBack();
    expect(win.here()).toBe(START);
    expect(page.phone(), "the pad is still there, with its queue").toMatchObject({ open: false });
    expect(page.padSlot()).toBe(slot);
    expect(page.start()).toMatchObject({ stage: "live", result: null });
    page.start()!.onEnter();
    expect(page.phone()).toMatchObject({ open: true });
    leavePad(page);
    expect(win.here()).toBe(PAGE);
    expect(page.start()).toBeUndefined();
    page.door()!.onOpen();
    // The browser's own Back walks the same two steps.
    win.back();
    expect(page.start()).toMatchObject({ stage: "live" });
    win.back();
    expect(page.door()).toBeDefined();
    await settle();
    expect(server.asked).toEqual([]);
  });

  it("after the result the start screen has it; the pad is open again from there", async () => {
    accept("core.start");
    server.outcome = { kind: "win", winner: "H" };
    openWindow(390, `${PAGE}?pad=open`);
    const page = await arrive(badminton, LINK);
    page.phone()!.onBack();
    expect(page.start()).toMatchObject({ stage: "over" });
    expect(page.start()!.result).toContain("Riverside");
    page.start()!.onEnter();
    expect(page.phone()).toMatchObject({ open: true });
  });

  it("the match started on another phone: the start screen gives way to the pad", async () => {
    const win = openWindow(390, PAGE);
    const page = await arrive(badminton, LINK);
    page.door()!.onOpen();
    expect(page.start()).toMatchObject({ stage: "before" });
    accept("core.start");
    page.start()!.start.press();
    await settle();
    expect(page.phone()).toMatchObject({ open: true });
    expect(win.urls()).toEqual([BEFORE, PAGE, START, `${PAGE}?pad=open`]);
  });
});

describe("Phone View, beside the Scoring heading of a wide page", () => {
  const link = (page: ReturnType<typeof open>) => page.island.tree().find((el) => el.type === PhoneViewLink)?.props;

  it("leads where the phone's own button does: the start screen before the match starts, the pad after", () => {
    view.mode = "wide";
    expect(link(open())).toEqual({ place: "start" });
    accept("core.start");
    expect(link(open())).toEqual({ place: "pad" });
  });

  it("is only there where a phone would get the pad: not on the phone itself, not for a sport without one, not for a viewer", () => {
    view.mode = "wide";
    accept("core.start");
    expect(link(open({}, badminton)), "premise: a sport with a phone pad has it").toBeDefined();
    expect(link(open({}, tabletennis)), "no phone pad").toBeUndefined();
    expect(link(open({ canEdit: false, canOrganise: false })), "may not score").toBeUndefined();
    view.mode = "phone";
    expect(link(open()), "on a phone").toBeUndefined();
  });
});

describe("where nothing changes", () => {
  it("?pad=open does nothing at 768 and up, for a sport with no phone board, and for a viewer who may not score", () => {
    accept("core.start");
    const cases = [
      { name: "wide", mode: "wide" as const, over: {}, module: cricket },
      { name: "no board", mode: "phone" as const, over: {}, module: tabletennis },
      { name: "viewer", mode: "phone" as const, over: { canEdit: false, canOrganise: false }, module: cricket },
    ];
    for (const { name, mode, over, module } of cases) {
      view.mode = mode;
      view.place = "page";
      const closed = open(over, module).shape();
      expect(closed.length, name).toBeGreaterThan(20);
      view.place = "pad";
      const page = open(over, module);
      expect(page.shape(), name).toEqual(closed);
      expect([page.door(), page.start()], name).toEqual([undefined, undefined]);
      if (page.pad() !== undefined) expect(page.phone()?.open ?? false, name).toBe(false);
    }
  });

  it("at 768 and up a cricket Start is the plain one, from today's button", async () => {
    view.mode = "wide";
    const page = open();
    (propsOf(page.startButton()!).onClick as () => void)();
    await settle();
    expect(server.asked).toEqual(["core.start"]);
  });

  it("before the width is known both are in the page, each hidden where it is not for", () => {
    view.mode = "unknown";
    accept("core.start");
    const page = open();
    const inSection = walk(propsOf(page.section()!).children as ReactNode);
    const around = (type: unknown) => inSection.find((el) => typeof el.type === "string" && walk(propsOf(el).children as ReactNode).some((child) => child.type === type));
    expect(propsOf(around(PhonePadDoor)!).className).toBe("md:hidden");
    expect(propsOf(around(ScorePad)!).className).toBe("max-md:hidden");
  });
});

const PAGE = "https://club.test/o/acme/c/cup/d/open/f/7";
const START = `${PAGE}?pad=start`;
const BEFORE = "https://club.test/o/acme/c/cup/match-day";
/** The page the server sent (a new tab, a sign-in on the way), and the page Match Day's link draws: only that one knows the width at once. */
const LINK = { clientMount: true, hydrate: true };
const ARRIVALS = [["a page load", { hydrate: true }], ["Match Day's link", LINK]] as const;
let leave: (() => void)[] = [];

/** A window of this width on `href`, reached from Match Day. */
function openWindow(width: number, href = `${PAGE}#start-match`) {
  const entries = [{ href: BEFORE, state: null as unknown }, { href, state: { __NA: true } as unknown }];
  let at = 1;
  // Next's router keeps the address itself. It follows a call to the history, unless the call carries `__NA`, which it takes for one of
  // its own; Back and Forward tell it the entry's address; and a refresh writes the one it has (its app-router.js).
  let routed = href;
  const own = (state: unknown) => (state as { __NA?: boolean } | null)?.__NA === true;
  const follow = (state: unknown, url: string) => {
    if (!own(state)) routed = url;
    return { href: url, state: { ...(state as object), __NA: true } };
  };
  /** Every refresh of the page: the address it was made at, and how many reads of the match were in by then. */
  const refreshed: { at: string; read: number }[] = [];
  view.refresh = () => {
    refreshed.push({ at: entries[at]!.href, read: server.read });
    entries[at] = { ...entries[at]!, href: routed };
  };
  const heard = new Map<string, Set<() => void>>();
  const travel = (by: number) => {
    at += by;
    routed = entries[at]!.href;
    heard.get("popstate")?.forEach((listener) => listener());
  };
  vi.stubGlobal("window", {
    innerWidth: width,
    innerHeight: 844,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => 0,
    get location() {
      return new URL(entries[at]!.href);
    },
    history: {
      get state() {
        return entries[at]!.state;
      },
      pushState: (state: unknown, _: string, url: string) => void entries.splice(++at, Infinity, follow(state, url)),
      replaceState: (state: unknown, _: string, url?: string) => void (entries[at] = follow(state, new URL(url ?? entries[at]!.href, PAGE).href)),
      go: travel,
    },
    matchMedia: () => ({ matches: width < 768, addEventListener: () => {}, removeEventListener: () => {} }),
    addEventListener: (type: string, listener: () => void) => void heard.set(type, (heard.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: () => void) => void heard.get(type)?.delete(listener),
  });
  return { refreshed, urls: () => entries.map((entry) => entry.href), here: () => entries[at]!.href, back: () => travel(-1), forward: () => travel(1) };
}
async function arrive(module: typeof cricket | typeof badminton | typeof tabletennis | typeof boardgame, how: Parameters<typeof renderIsland>[3], over: Partial<ConsoleProps> = {}) {
  const page = open(over, module, how);
  leave.push(() => page.island.unmount());
  await settle();
  return page;
}
/** Out of the pad: its Back, then the start screen's. */
function leavePad(page: ReturnType<typeof open>) {
  page.phone()!.onBack();
  page.start()!.onBack!();
}
/** For a describe whose tests read the width and the address from such a window. */
function inAWindow() {
  beforeEach(() => void (view.real = true));
  afterEach(() => {
    leave.forEach((go) => go());
    leave = [];
    vi.unstubAllGlobals();
    view.refresh = () => {};
  });
}

// Match Day's court card opens this page with `#start-match`, and the page presses its own Start once (`START_ON_OPEN`). The width, the
// address and the history below are read by the product's own hooks.
describe("Match Day's Start match", () => {
  inAWindow();

  it.each(ARRIVALS)("cricket on a phone, by %s: the pad opens on the toss, and nothing is sent before it is answered", async (_, how) => {
    const win = openWindow(390);
    const page = await arrive(cricket, how);
    expect(server.asked, "a Start before the toss would lose it").toEqual([]);
    expect(page.start()?.start, "the pad is open and asks").toMatchObject({ asking: true });
    page.answer("home");
    page.answer("bat");
    await settle();
    expect(server.asked).toEqual(["cricket.toss", "core.start"]);
    expect(page.phone()).toMatchObject({ open: true });
    expect(win.urls(), "the start screen is under the pad, and the match page under that").toEqual([BEFORE, PAGE, START, `${PAGE}?pad=open`]);
    leavePad(page);
    expect(win.here()).toBe(PAGE);
    expect(page.door()).toMatchObject({ label: en["runsheet.action.score"] });
  });

  it.each(ARRIVALS)("badminton on a phone, by %s: started once, on the open pad; neither Back nor a reload starts it again", async (_, how) => {
    const win = openWindow(390);
    const page = await arrive(badminton, how);
    expect(server.asked).toEqual(["core.start"]);
    expect(page.phone()).toMatchObject({ open: true });
    expect(win.urls()).toEqual([BEFORE, PAGE, START, `${PAGE}?pad=open`]);
    leavePad(page);
    await settle();
    expect(win.here()).toBe(PAGE);
    expect(page.door()).toMatchObject({ label: en["runsheet.action.score"] });
    expect(server.asked).toEqual(["core.start"]);
  });

  it("nothing is pressed until the width is known, and then it is pressed once", async () => {
    openWindow(390);
    view.real = false;
    view.mode = "unknown";
    const page = await arrive(cricket, {});
    expect(server.asked).toEqual([]);
    view.mode = "wide";
    page.again();
    await settle();
    page.again();
    await settle();
    expect(server.asked).toEqual(["core.start"]);
  });

  it("the toss left unanswered: Back is the match page, and the page drawn again from the router's memory asks for nothing", async () => {
    const win = openWindow(390);
    const page = await arrive(cricket, LINK);
    win.back();
    expect(win.here()).toBe(PAGE);
    expect(page.door()).toMatchObject({ label: en["score.startMatch"] });
    page.island.unmount();
    leave = [];
    const again = await arrive(cricket, LINK);
    expect([again.start(), again.door()?.label]).toEqual([undefined, en["score.startMatch"]]);
    expect(server.asked).toEqual([]);
  });

  it("in a division nobody has started: its confirmation is over the open pad; Back leaves the page as it was, with nothing sent", async () => {
    server.divisionOpen = false;
    const divisionStart = { divisionId: "d1", entrantsLine: "closes" as const, competitionPromotes: false, unlistedDraft: false, settingsHref: "/settings", board: [], entrantNames: {} };
    const win = openWindow(390);
    const page = await arrive(badminton, LINK, { divisionStart });
    const confirmation = () => propsOf(page.island.tree().find((el) => el.type === StartConfirmDialog)!) as { open: boolean; onConfirm: () => void };
    expect(confirmation().open).toBe(true);
    expect((propsOf(page.island.tree().find((el) => el.type === OverPad)!) as { up: boolean }).up).toBe(true);
    win.back();
    expect(confirmation().open).toBe(false);
    expect(page.door()).toMatchObject({ label: en["score.startMatch"] });
    expect(server.asked).toEqual([]);

    page.door()!.onOpen();
    page.start()!.start.press();
    confirmation().onConfirm();
    await settle();
    expect(server.asked).toEqual(["division.start", "core.start"]);
    expect(page.phone()).toMatchObject({ open: true });
  });

  it("a match under way, or a viewer who may not score: nothing is pressed and no pad opens", async () => {
    accept("core.start");
    for (const over of [{}, { canEdit: false, canOrganise: false }]) {
      const win = openWindow(390);
      const page = await arrive(cricket, LINK, over);
      expect(server.asked).toEqual([]);
      expect(page.section() === undefined || page.phone()!.open === false).toBe(true);
      expect(win.urls()).toEqual([BEFORE, PAGE]);
    }
  });

  // The address is acted on once an arrival, at every width.
  const WIDTHS = [["a phone", 390], ["a desktop", 1280]] as const;

  it.each(WIDTHS)("on %s: a Start that was undone is not pressed again by a reload, whatever refreshed the page in between", async (_, width) => {
    const win = openWindow(width);
    await arrive(badminton, LINK);
    expect(server.asked, "a normal arrival presses once").toEqual(["core.start"]);
    view.refresh();
    expect(new URL(win.here()).hash, "gone for good").toBe("");
    server.ledger = [];
    leave.splice(0).forEach((go) => go());
    await arrive(badminton, { hydrate: true });
    expect(server.asked).toEqual(["core.start"]);
  });

  it.each(WIDTHS)("on %s: a match under way on arrival, then its Start undone: neither a refresh nor a reload presses", async (_, width) => {
    accept("core.start");
    const win = openWindow(width);
    await arrive(badminton, LINK);
    view.refresh();
    expect(win.here()).toBe(PAGE);
    server.ledger = [];
    leave.splice(0).forEach((go) => go());
    await arrive(badminton, { hydrate: true });
    expect(server.asked).toEqual([]);
  });

  it.each(WIDTHS)("on %s: Forward after a refused Start draws the page from the router's memory and sends no new one", async (_, width) => {
    server.refuse = "core.start";
    const win = openWindow(width);
    const page = await arrive(badminton, LINK);
    expect(server.asked).toEqual(["core.start"]);
    if (page.start()) page.start()!.onBack!();
    win.back();
    expect(win.here()).toBe(BEFORE);
    leave.splice(0).forEach((go) => go());
    win.forward();
    expect(win.here()).toBe(PAGE);
    await arrive(badminton, LINK);
    expect(server.asked).toEqual(["core.start"]);
  });

  it("from 768 up, and for a sport with no phone board at any width, it is the plain Start on the page", async () => {
    const cases = [[cricket, 768], [badminton, 1280], [tabletennis, 390], [tabletennis, 1280]] as const;
    for (const [module, width] of cases) {
      for (const [how, arrives] of ARRIVALS) {
        const name = `${module.key} ${width} ${how}`;
        server.ledger = [];
        server.asked = [];
        const win = openWindow(width);
        const page = await arrive(module, arrives);
        expect(server.asked, name).toEqual(["core.start"]);
        expect(page.phone()?.open ?? false, name).toBe(false);
        expect(win.urls(), name).toEqual([BEFORE, PAGE]);
        page.island.unmount();
        leave = [];
      }
    }
  });
});

// Next draws a page for each address and keeps it. A refresh under the pad's address leaves the match page's own copy empty: a Back to it
// then shows the page before it (seen on a build, 2026-12-23). So under the open pad the refresh waits, and the page has it once it is back.
describe("the page's refresh, held back while the phone pad is open", () => {
  inAWindow();
  /** The match page, reached by a link; on a phone its button opens the pad, which starts the match. */
  async function started({ width = 390, module = badminton as typeof cricket | typeof badminton } = {}) {
    const win = openWindow(width, PAGE);
    const page = await arrive(module, LINK);
    if (width < 768) {
      page.door()!.onOpen();
      page.start()!.start.press();
    } else (propsOf(page.startButton()!).onClick as () => void)();
    if (module === cricket) {
      page.answer("home");
      page.answer("bat");
    }
    await settle();
    expect(accepted(), "premise: the match is started").toEqual(module === cricket ? ["cricket.toss", "core.start"] : ["core.start"]);
    return { win, page };
  }
  type Started = Awaited<ReturnType<typeof started>>;
  const rows = (page: Started["page"]) => (propsOf(page.island.tree().find((el) => el.type === ActivityPanel)!).events as unknown[]).length;
  /** What the pad tells the page after a tap has landed. */
  const tapLands = async (page: Started["page"]) => {
    accept("a.tap");
    (propsOf(page.pad()!).onEvents as () => void)();
    await settle();
  };

  // While the pad can still open the line-up nothing has been scored.
  const WAYS: [string, typeof cricket | typeof badminton, (to: Started) => void, "unscored"?][] = [
    ["its Back and the start screen's", badminton, ({ page }) => leavePad(page)],
    ["the same, after a cricket toss", cricket, ({ page }) => leavePad(page)],
    ["the browser's Back, twice", badminton, ({ win }) => (win.back(), win.back())],
    ["the pad's way to the line-up", cricket, ({ page }) => (propsOf(page.pad()!).onOpenLineup as () => void)(), "unscored"],
  ];
  it("closed: the page is told, so that the second tap of a quick double on Back does not press what lies under it", async () => {
    const { page } = await started();
    const told = () => propsOf(page.island.tree().find((el) => el.type === ClosedPadGuard)!).open;
    expect(told()).toBe(true);
    page.phone()!.onBack();
    expect(told(), "the start screen is still over the page").toBe(true);
    page.start()!.onBack!();
    expect(told()).toBe(false);
  });

  it.each(WAYS)("closed by %s: nothing is refreshed under the pad, then the page once, at its own address, after a read", async (_, module, close, unscored) => {
    const at = await started({ module });
    if (!unscored) await tapLands(at.page);
    expect(at.win.refreshed, "under the open pad").toEqual([]);
    const read = server.read;
    close(at);
    expect(at.win.here()).toBe(PAGE);
    expect(at.win.refreshed, "not before the match was read").toEqual([]);
    // The page itself has the new state at once, from its own reads: nobody waits for the refresh.
    expect(at.page.door()).toMatchObject({ label: en["runsheet.action.score"] });
    expect(rows(at.page)).toBe(server.ledger.length);
    await settle();
    expect(at.win.refreshed).toEqual([{ at: PAGE, read: read + 1 }]);
    await tapLands(at.page);
    expect(at.win.refreshed, "once").toHaveLength(1);
  });

  it("several writes of the page under one open pad are one refresh", async () => {
    const { win, page } = await started();
    (propsOf(page.island.tree().find((el) => el.type === ActivityPanel)!).onVoid as (id: string) => void)("ev-1");
    await settle();
    page.start()!.start.press();
    await settle();
    expect(server.asked, "premise: three writes of the page's own").toEqual(["core.start", "core.void", "core.start"]);
    expect(win.refreshed).toEqual([]);
    leavePad(page);
    await settle();
    expect(win.refreshed.map(({ at }) => at)).toEqual([PAGE]);
  });

  it("the match ends on the pad: it stays open with the result, and the refresh waits for Close", async () => {
    const { win, page } = await started();
    server.outcome = { kind: "win", winner: "H" };
    await tapLands(page);
    expect(page.phone()).toMatchObject({ open: true });
    expect(win.refreshed).toEqual([]);
    leavePad(page);
    await settle();
    expect(win.refreshed.map(({ at }) => at)).toEqual([PAGE]);
    expect(page.island.tree().some((el) => propsOf(el)["data-testid"] === "console-decided-line")).toBe(true);
  });

  it("the result is made final elsewhere, which takes the pad away: its address goes too, and the page is refreshed at its own", async () => {
    const { win, page } = await started();
    server.outcome = { kind: "win", winner: "H" };
    server.finalized = true;
    await tapLands(page);
    expect(page.pad(), "no pad any more").toBeUndefined();
    expect(win.here()).toBe(PAGE);
    expect(win.refreshed.map(({ at }) => at)).toEqual([PAGE]);
  });

  it("Close with no network: the page stays as it is, and the next read that lands brings the refresh", async () => {
    const { win, page } = await started();
    server.loseReads = true;
    leavePad(page);
    await settle();
    await tapLands(page);
    expect(win.refreshed, "a refresh now would be a page load, and could lose the page").toEqual([]);
    expect(refreshIsOwed("f1")).toBe(true);
    server.loseReads = false;
    await tapLands(page);
    expect(win.refreshed.map(({ at }) => at)).toEqual([PAGE]);
  });

  it("entries voided from the page's own list, and the read after them is lost: the refresh waits for a read", async () => {
    const { win, page } = await started();
    await tapLands(page);
    leavePad(page);
    await settle();
    expect(win.refreshed, "premise: the Start's own is done").toHaveLength(1);
    server.loseReads = true;
    (propsOf(page.island.tree().find((el) => el.type === ActivityPanel)!).onVoidBack as (ids: string[]) => void)([server.ledger.at(-1)!.id]);
    await settle();
    expect(server.asked.at(-1), "premise: it was voided").toBe("core.void");
    expect(win.refreshed).toHaveLength(1);
    server.loseReads = false;
    await tapLands(page);
    expect(win.refreshed.map(({ at }) => at)).toEqual([PAGE, PAGE]);
  });

  it("closed before the read after the Start is in, and that read is lost: still not without a read", async () => {
    const win = openWindow(390, PAGE);
    const page = await arrive(badminton, LINK);
    page.door()!.onOpen();
    server.loseReads = true;
    page.start()!.start.press();
    page.start()!.onBack!();
    await new Promise((r) => setTimeout(r, READBACK_RETRY_MS + 200));
    expect(accepted(), "premise: the Start landed").toEqual(["core.start"]);
    expect(win.here()).toBe(PAGE);
    expect(win.refreshed).toEqual([]);
    server.loseReads = false;
    await tapLands(page);
    expect(win.refreshed.map(({ at }) => at)).toEqual([PAGE]);
  });

  it("the page left by a link before it was refreshed, then drawn again by Back: it is refreshed then", async () => {
    const { win, page } = await started();
    server.loseReads = true;
    leavePad(page);
    await settle();
    page.island.unmount();
    leave = [];
    server.loseReads = false;
    await arrive(badminton, LINK);
    expect(win.refreshed.map(({ at }) => at)).toEqual([PAGE]);
  });

  it("the pad opened again before the page was refreshed: it waits for the next Close", async () => {
    const { win, page } = await started();
    leavePad(page);
    page.door()!.onOpen();
    await settle();
    expect(page.phone()).toMatchObject({ open: true });
    expect(win.refreshed).toEqual([]);
    leavePad(page);
    await settle();
    expect(win.refreshed.map(({ at }) => at)).toEqual([PAGE]);
  });

  it("with nothing held back, opening and closing the pad reads and refreshes nothing", async () => {
    accept("core.start");
    const win = openWindow(390, PAGE);
    const page = await arrive(badminton, LINK);
    page.door()!.onOpen();
    const read = server.read;
    leavePad(page);
    await settle();
    expect([server.read - read, win.refreshed]).toEqual([0, []]);
  });

  it("from 768 up the refresh follows the Start at once, as it always has, also when the read after it is lost", async () => {
    const usual = await started({ width: 1280 });
    expect(usual.win.refreshed.map(({ at }) => at)).toEqual([PAGE]);
    leave.splice(0).forEach((go) => go());

    server.ledger = [];
    const win = openWindow(1280, `${PAGE}?pad=open`);
    const page = await arrive(badminton, LINK);
    server.loseReads = true;
    (propsOf(page.startButton()!).onClick as () => void)();
    await new Promise((r) => setTimeout(r, READBACK_RETRY_MS + 200));
    expect(win.refreshed.map(({ at }) => at), "whatever the address says").toEqual([`${PAGE}?pad=open`]);
    server.loseReads = false;
    await tapLands(page);
    expect(win.refreshed, "and a tap asks for no refresh").toHaveLength(1);
  });
});
