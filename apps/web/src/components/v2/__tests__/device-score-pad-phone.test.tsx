// The courtside link on a phone (spec 2026-12-21, sections 5 and 6): a sport with a phone board starts, scores and ends in one
// full-screen frame. The fake server below keeps a ledger and refuses a stale seq, and refuses a toss after the Start as the engine
// does, so the order of the two writes is asserted from what it accepted and not from what was called.
// Sport: cricket, the first with a phone board and the one that asks before the start. Football and both hockeys ask nothing. Table
// tennis stands for every sport without a board.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState, type ReactElement, type ReactNode } from "react";
import { cricket } from "@seazn/engine/sports/cricket";
import { football } from "@seazn/engine/sports/football";
import { hockey } from "@seazn/engine/sports/hockey";
import { icehockey } from "@seazn/engine/sports/icehockey";
import { DeviceScorePad, type PadEventIn } from "@/components/v2/device-score-pad";
import { shouldMountPad, type SideInfo } from "@/components/v2/fixture-console";
import { OpenInAppRow } from "@/components/v2/open-in-app";
import { TimeCallControl } from "@/components/v2/time-call-control";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { ScoringErrorBoundary } from "@/components/v2/scoring-error-boundary";
import type { PhoneHostProps } from "@/components/v2/scorepad/v3/phone/phone-shell";
import { PhoneStart, type PhoneStartProps } from "@/components/v2/scorepad/v3/phone/phone-start";
import { PhoneViewLink } from "@/components/v2/scorepad/v3/phone/phone-view-link";
import { StartTossQuestion, tossQuestion } from "@/components/v2/scorepad/v3/start-match-control";
import { serveSlot } from "@/components/v2/scorepad/v3/skins/serve-pick";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import enPublic from "@/dictionaries/en/public.json";
import en from "@/dictionaries/en/ui.json";
import { rulesLineText } from "@/lib/rules-line";
import { decidedKey } from "@/lib/scan-screen";
import { matchRulesLine } from "@/server/public-site/describe-rules";

const view = vi.hoisted(() => ({ mode: "phone" as "phone" | "wide" | "unknown", remembered: [] as string[], exit: null as (() => void) | null, said: null as string | null }));
// Every sport has a phone board. One without it, as a new sport comes, is table tennis with its board taken away.
vi.mock("@/components/v2/scorepad/v3/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/v2/scorepad/v3/registry")>();
  return { ...actual, hasPhoneBoard: (key: string) => key !== "tabletennis" && actual.hasPhoneBoard(key) };
});
vi.mock("@/components/v2/scorepad/v3/phone/use-phone-pad", () => ({ usePhonePad: () => view.mode }));
vi.mock("@/components/v2/scorepad/v3/phone/own-entries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/v2/scorepad/v3/phone/own-entries")>()),
  useRememberedEntries: () => view.remembered,
}));
// Where the pad stands, without an address: the hook's own tests have the address (use-pad-place.test.ts). `view.said` is what one would
// say, which like the width is not known in the first render.
vi.mock("@/components/v2/scorepad/v3/phone/use-pad-place", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/v2/scorepad/v3/phone/use-pad-place")>()),
  usePadPlace: (unsaid: string) => {
    const [gone, go] = useState<string | null>(null);
    return { place: gone ?? (view.mode === "unknown" ? null : view.said) ?? unsaid, toPad: () => go("pad"), toStart: () => go("start"), toPage: () => go("page") };
  },
}));
vi.mock("@/components/v2/quick-match-back-link", () => ({ useQuickMatchExit: () => view.exit }));

const ME = "link-me";
/** A real format, parsed as the server's bootstrap parses it: with one that does not parse the page mounts no pad once decided. */
const T20 = cricket.configSchema.parse(cricket.variants.t20);
const REAL: Record<string, { moduleVersion: string; resolvedConfig: Record<string, unknown> }> = {
  cricket: { moduleVersion: cricket.version, resolvedConfig: T20 },
  football: { moduleVersion: football.version, resolvedConfig: football.configSchema.parse({}) },
  hockey: { moduleVersion: hockey.version, resolvedConfig: { ...hockey.configSchema.parse(hockey.variants["fih-outdoor"]) } },
  icehockey: { moduleVersion: icehockey.version, resolvedConfig: { ...icehockey.configSchema.parse(icehockey.variants.iihf) } },
};
const server = vi.hoisted(() => ({
  ledger: [] as { id: string; seq: number; type: string; payload: unknown; device_link_id: string; voids_event_id: string | null; screen_entry_voidable?: true }[],
  /** Requests as they came: the refused ones too. */
  asked: [] as string[],
  /** Refuse the next write of this type, with this code. */
  refuse: null as { type: string; code: string } | null,
  /** Lose the next reads: the two of one re-read, or more. */
  loseReads: 0,
  /** Lose the next writes on their way: no answer, and nothing recorded. */
  loseWrites: 0,
  outcome: null as unknown,
  /** What GET /rules answers. */
  rules: null as { cfg: unknown; rules_version: number; format_line: string | null } | null,
}));
const standing = () => server.ledger.filter((e) => e.type !== "core.void" && !server.ledger.some((v) => v.voids_event_id === e.id));
const has = (type: string) => standing().some((e) => e.type === type);
const stateNow = () => ({
  status: server.outcome !== null ? "decided" : has("core.start") ? "in_play" : "scheduled",
  last_seq: server.ledger.length,
  summary: null,
  state: server.ledger.length === 0 ? null : { phase: has("core.start") ? "live" : "pre", tossTaken: has("cricket.toss") },
  outcome: server.outcome,
});
const accept = (type: string, payload: unknown = {}, over: Partial<(typeof server.ledger)[number]> = {}) =>
  void server.ledger.push({ id: `ev-${server.ledger.length + 1}`, seq: server.ledger.length + 1, type, payload, device_link_id: ME, voids_event_id: null, ...over });

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: { type: string; payload: { event_id?: string }; expected_seq: number } }) => {
      if (options?.method !== "POST" && server.loseReads > 0) {
        server.loseReads -= 1;
        throw new TypeError("Failed to fetch");
      }
      if (url.endsWith("/rules")) return server.rules;
      if (options?.method !== "POST") return url.includes("/events") ? server.ledger.map((e) => ({ ...e, recorded_at: "2026-12-22T10:00:00.000Z" })) : stateNow();
      const { type, payload, expected_seq } = options.json!;
      server.asked.push(type);
      if (server.loseWrites > 0) {
        server.loseWrites -= 1;
        throw new TypeError("Failed to fetch");
      }
      const no = (code: string) => new actual.ApiV1Error("refused", 422, code);
      if (server.refuse?.type === type) {
        const { code } = server.refuse;
        server.refuse = null;
        throw no(code);
      }
      if (expected_seq !== server.ledger.length) throw no("SEQ_CONFLICT");
      if (type === "cricket.toss" && has("core.start")) throw no("WRONG_PHASE");
      accept(type, payload, type === "core.void" ? { voids_event_id: payload.event_id! } : {});
      return {};
    }),
  };
});

const side = (id: string, name: string): SideInfo => ({ id, name, members: [], lineup: [] });
type PadProps = Parameters<typeof DeviceScorePad>[0];
const PLACE = ["Cup", "Open", "Group A · Round 1 · Match 4"];
function props(over: Partial<PadProps> = {}): PadProps {
  const sportKey = over.sport?.key ?? "cricket";
  const events = server.ledger.map((e) => ({ ...e, recorded_at: "2026-12-22T10:00:00.000Z" })) as PadEventIn[];
  return {
    token: "dl_test",
    deviceLinkId: ME,
    fixture: { id: "f1", round_no: 1, venue: null, court_label: "Court 2", competition_name: "Cup", division_name: "Open", match_ref: "R1·1", scheduled_label: "10:00", place: PLACE },
    sport: { key: sportKey, config: {}, scorerLabel: "Scorer", positionGroups: [], roles: [], lineupSize: 11, benchMax: 4 },
    home: side("H", "Riverside"),
    away: side("A", "Summit"),
    initialState: stateNow() as PadProps["initialState"],
    initialEvents: events,
    scorePadV2: {
      ...(REAL[sportKey] ?? { moduleVersion: "1.0.0", resolvedConfig: {} }),
      initialEvents: [],
      entitlements: {},
      stageKind: "league",
      identity: { recordedBy: null, deviceLinkId: ME },
      divisionId: "d1",
    },
    ...over,
  };
}
const FOOTBALL = { key: "football", config: {}, scorerLabel: "Referee", positionGroups: [], roles: [], lineupSize: 11, benchMax: 7 };
const HOCKEY = { key: "hockey", config: {}, scorerLabel: "Umpire", positionGroups: [], roles: [], lineupSize: 11, benchMax: 5 };
const ICE_HOCKEY = { ...HOCKEY, key: "icehockey", scorerLabel: "Referee", lineupSize: 6 };
const VOLLEYBALL = { ...HOCKEY, key: "volleyball", scorerLabel: "Scorer", lineupSize: 6 };
const tabletennis = { key: "tabletennis", config: {}, scorerLabel: "Umpire", positionGroups: [], roles: [], lineupSize: 2, benchMax: 1 };

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
function open(over: Partial<PadProps> = {}) {
  const island = renderIsland(DeviceScorePad, props(over));
  const find = (type: unknown): ReactElement | undefined => island.tree().find((el) => el.type === type);
  const testId = (tree: ReactElement[], id: string) => tree.find((el) => propsOf(el)["data-testid"] === id);
  return {
    island,
    /** Once the match has started the pad draws it, in its own place. */
    startScreen: () => {
      const pad = find(ScorePad);
      const inPad = pad && (propsOf(pad).phone as PhoneHostProps | undefined)?.closed?.("1 waiting to send");
      return (find(PhoneStart) ?? walk(inPad).find((el) => el.type === PhoneStart))?.props as PhoneStartProps | undefined;
    },
    pad: () => find(ScorePad),
    phone: () => propsOf(find(ScorePad)!).phone as PhoneHostProps | undefined,
    today: () => ({
      header: find("header") !== undefined,
      confirm: testId(island.tree(), "scan-confirm") !== undefined,
      start: testId(island.tree(), "score-start-match"),
      voidMine: testId(island.tree(), "device-void-mine") !== undefined,
      words: island.tree().map(textOf).join("\n"),
    }),
    /** Answer the question on screen with one of its chips. */
    answer: (id: string) => {
      const screen = find(PhoneStart)!.props as PhoneStartProps;
      const { spec } = tossQuestion(screen.start, screen.home, screen.away, (key) => key);
      screen.start.choose(spec.chips.find((chip) => chip.id === id)!);
    },
    outer: () => propsOf(island.tree()[0]!).className as string,
  };
}
const within = (node: ReactNode) => walk(node);
const rowIn = (node: ReactNode, testId: string) => within(node).find((el) => propsOf(el)["data-testid"] === testId);
const accepted = () => server.ledger.map((e) => e.type);

beforeEach(() => {
  view.mode = "phone";
  view.remembered = [];
  server.ledger = [];
  server.asked = [];
  server.refuse = null;
  server.loseReads = 0;
  server.loseWrites = 0;
  server.outcome = null;
  server.rules = null;
  view.exit = null;
  view.said = null;
  vi.useRealTimers();
});

describe("shouldMountPad", () => {
  const spec = (phase: string) => ({ panels: [{ phase }] }) as unknown as Parameters<typeof shouldMountPad>[0]["padSpec"];
  it("keepOnPhone keeps a decided pad; without it a decided pad needs a post-phase panel, as before", () => {
    expect(shouldMountPad({ decided: true, padSpec: spec("live"), keepOnPhone: true })).toBe(true);
    for (const keepOnPhone of [undefined, false]) {
      expect(shouldMountPad({ decided: true, padSpec: spec("live"), keepOnPhone })).toBe(false);
      expect(shouldMountPad({ decided: true, padSpec: spec("post"), keepOnPhone })).toBe(true);
      expect(shouldMountPad({ decided: false, padSpec: spec("live"), keepOnPhone })).toBe(true);
    }
  });
});

describe("before the start", () => {
  it("one frame and nothing of today's page: the match, Start, and the way out only where there is one", () => {
    const page = open();
    expect(page.startScreen()).toMatchObject({ onBack: null, stage: "before", place: PLACE, home: { id: "H", name: "Riverside" }, away: { id: "A", name: "Summit" }, busy: false, notice: null });
    expect(page.pad()).toBeUndefined();
    expect(page.today()).toMatchObject({ header: false, confirm: false, start: undefined, voidMine: false });
    const card = within(page.startScreen()!.card).map(textOf).join("\n");
    for (const fact of ["Court 2", "10:00", "R1·1"]) expect(card).toContain(fact);
    expect(within(open({ quickMatch: true }).startScreen()!.card).map(textOf).join("\n"), "no printed sheet to check it against").not.toContain("R1·1");
  });

  it("the toss is accepted first, then the Start; the pad then takes the frame over from the start screen", async () => {
    const page = open();
    page.startScreen()!.start.press();
    page.answer("away");
    expect(server.asked, "the first answer sends nothing").toEqual([]);
    page.answer("bowl");
    await settle();
    expect(accepted()).toEqual(["cricket.toss", "core.start"]);
    expect(server.ledger[0]!.payload).toEqual({ wonBy: "A", elected: "bowl" });
    expect(page.startScreen(), "never two frames").toBeUndefined();
    expect(page.phone()).toMatchObject({ open: true });
    expect((propsOf(page.pad()!).initialEvents as { type: string }[]).map((e) => e.type), "on the ledger that has both").toEqual(["cricket.toss", "core.start"]);
    expect(propsOf(page.pad()!).divisionId, "the recording level this phone remembers is the division's").toBe("d1");
  });

  it("the toss is in and the Start is refused: the reason is on this screen, and the next Start sends no second toss", async () => {
    const page = open();
    server.refuse = { type: "core.start", code: "DIVISION_NOT_STARTED" };
    page.startScreen()!.start.press();
    page.answer("home");
    page.answer("bat");
    await settle();
    expect(accepted()).toEqual(["cricket.toss"]);
    const refused = page.startScreen()!;
    expect(refused.start.asking).toBe(false);
    expect(textOf(refused.notice).length, "a reason").toBeGreaterThan(0);
    refused.start.press();
    await settle();
    expect(server.asked).toEqual(["cricket.toss", "core.start", "core.start"]);
    expect(page.pad()).toBeDefined();
  });

  it("the toss is in but the read after it is lost: the next Start reads the match again and asks nothing twice", async () => {
    vi.useFakeTimers();
    const page = open();
    page.startScreen()!.start.press();
    page.answer("home");
    server.loseReads = 2;
    page.answer("bat");
    await vi.advanceTimersByTimeAsync(0);
    expect(accepted(), "saved, and this page has not seen it").toEqual(["cricket.toss"]);
    expect(page.startScreen()!.start.asking).toBe(false);

    server.loseReads = Infinity;
    page.startScreen()!.start.press();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(page.startScreen()!.start.sending, "it is still trying, and the screen can say so").toBe(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(page.startScreen()!.start.asking, "nothing is asked on an old state").toBe(false);
    expect(page.startScreen()!.start.sending).toBe(false);
    expect(textOf(page.startScreen()!.notice)).toContain(en["device.failed"]);
    expect(server.asked).toEqual(["cricket.toss"]);

    // One lost read is ridden out within the same press.
    server.loseReads = 2;
    page.startScreen()!.start.press();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.asked).toEqual(["cricket.toss", "core.start"]);
    expect(page.pad()).toBeDefined();
  });

  it("a Start that owes no question goes out even when the match cannot be read, as it always did", async () => {
    vi.useFakeTimers();
    accept("cricket.toss", { wonBy: "H", elected: "bat" });
    const page = open();
    server.loseWrites = 4; // the first try and its three retries
    page.startScreen()!.start.press();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(server.asked).toHaveLength(4);
    expect(accepted()).toEqual(["cricket.toss"]);

    server.loseReads = 8; // the read before the Start and its three retries
    page.startScreen()!.start.press();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(accepted()).toEqual(["cricket.toss", "core.start"]);
    expect(page.pad()).toBeDefined();
  });

  it("a toss recorded before this page loaded is not asked again", async () => {
    accept("cricket.toss", { wonBy: "H", elected: "bat" }, { device_link_id: "another-link" });
    const page = open();
    page.startScreen()!.start.press();
    expect(page.startScreen()!.start.asking).toBe(false);
    await settle();
    expect(server.asked).toEqual(["core.start"]);
  });

  it("two quick taps send one request: on Start, on an answer and on Skip", async () => {
    const atElected = () => {
      server.ledger = [];
      server.asked = [];
      const page = open();
      page.startScreen()!.start.press();
      page.answer("home");
      return page;
    };
    // Taken before the first tap: what the second one still holds, because the screen has not been drawn again.
    const answered = atElected();
    const screen = answered.startScreen()!;
    const bat = tossQuestion(screen.start, screen.home, screen.away, (key) => key).spec.chips.find(({ id }) => id === "bat")!;
    screen.start.choose(bat);
    screen.start.choose(bat);
    await settle();
    expect(server.asked).toEqual(["cricket.toss", "core.start"]);

    const { skip } = atElected().startScreen()!.start;
    skip!();
    skip!();
    await settle();
    expect(server.asked).toEqual(["core.start"]);

    server.ledger = [];
    server.asked = [];
    accept("cricket.toss", { wonBy: "H", elected: "bat" });
    const { press } = open().startScreen()!.start;
    press();
    press();
    await settle();
    expect(server.asked).toEqual(["core.start"]);
  });

  it("volleyball: Start asks who serves first, the Start alone goes out, and the pad gets the answer", async () => {
    const page = open({ sport: VOLLEYBALL });
    page.startScreen()!.start.press();
    expect([page.startScreen()!.start.kind, server.asked]).toEqual(["serve", []]);
    page.answer("home");
    await settle();
    expect(accepted()).toEqual(["core.start"]);
    expect(open({ sport: VOLLEYBALL }).startScreen()?.start.asking ?? false, "not asked again").toBe(false);
    expect(page.phone()!.picks).toEqual({ [serveSlot(1, 0, 0)]: "home" });
  });

  it("Skip starts with no toss; a quick match has no Skip", async () => {
    const page = open();
    page.startScreen()!.start.press();
    page.startScreen()!.start.skip!();
    await settle();
    expect(accepted()).toEqual(["core.start"]);

    server.ledger = [];
    const quick = open({ quickMatch: true });
    quick.startScreen()!.start.press();
    expect(quick.startScreen()!.start.skip).toBeNull();
  });

  it("a toss this link recorded can still be taken back from this screen", async () => {
    accept("cricket.toss", { wonBy: "H", elected: "bat" });
    const page = open();
    const undo = rowIn(page.startScreen()!.card, "device-void-mine")!;
    expect(propsOf(undo).title, "the entry in words, as on a wide screen").toContain(en["event.cricket.toss"]);
    expect(propsOf(undo).title).not.toContain("cricket.toss");
    (propsOf(undo).onClick as () => void)();
    await settle();
    expect(accepted()).toEqual(["cricket.toss", "core.void"]);
    page.startScreen()!.start.press();
    expect(page.startScreen()!.start.asking, "and it is asked again").toBe(true);
  });
});

describe("the way back", () => {
  const publicPage = (page: ReturnType<typeof open>) => within(page.startScreen()!.card).find((el) => propsOf(el)["data-role"] === "phone-public-page");

  it("a match under way opens on the pad; its Back is the start screen, one tap from the pad again, and nothing is sent", async () => {
    accept("core.start");
    accept("cricket.ball");
    const page = open();
    expect(page.phone()).toMatchObject({ open: true });
    page.phone()!.onBack();
    expect(page.phone(), "the pad is still there, with its queue").toMatchObject({ open: false });
    expect(page.startScreen()).toMatchObject({ stage: "live", result: null, place: PLACE, unsent: "1 waiting to send" });
    expect(rowIn(page.startScreen()!.card, "device-void-mine"), "taken back on the pad").toBeUndefined();
    expect(within(page.startScreen()!.card).map(textOf).join("\n")).not.toContain(en["device.scan.confirmHint"]);
    page.startScreen()!.onEnter();
    expect(page.phone()).toMatchObject({ open: true });
    await settle();
    expect(server.asked).toEqual([]);
  });

  it("football: the match in words and a Start that asks nothing; one tap starts it, and Back on the pad comes here and sends nothing", async () => {
    const page = open({ sport: FOOTBALL });
    const before = page.startScreen()!;
    expect(before).toMatchObject({ onBack: null, stage: "before", place: PLACE, sportKey: "football" });
    const drawn = renderIsland(PhoneStart, before).tree().map(textOf);
    expect([...PLACE, "Riverside", "Summit", en["score.startMatch"]].filter((words) => !drawn.includes(words)), "all of it is there, each in a line of its own").toEqual([]);
    before.start.press();
    expect(page.startScreen()!.start.asking, "no toss").toBe(false);
    await settle();
    expect(server.asked).toEqual(["core.start"]);
    expect(page.phone()).toMatchObject({ open: true });

    page.phone()!.onBack();
    expect(page.phone(), "the pad is still there, with its queue").toMatchObject({ open: false });
    expect(page.startScreen()).toMatchObject({ stage: "live", result: null, place: PLACE });
    await settle();
    expect(server.asked).toEqual(["core.start"]);
  });

  it.each([
    { name: "field hockey", sport: HOCKEY, module: hockey, rules: "4 quarters of 15 min" },
    { name: "ice hockey", sport: ICE_HOCKEY, module: icehockey, rules: "3 periods of 20 min, overtime (5 min), shoot-out (5 each)" },
  ])("$name: the match in words, its rules as the server writes them, and a Start that asks nothing; Back on the pad says Continue scoring and sends nothing", async ({ sport, module, rules }) => {
    const { resolvedConfig } = REAL[sport.key]!;
    const line = matchRulesLine(sport.key, module as never, resolvedConfig, resolvedConfig);
    const page = open({ sport, formatLine: rulesLineText(enPublic, line!) });
    const before = page.startScreen()!;
    expect(before).toMatchObject({ onBack: null, stage: "before", place: PLACE, sportKey: sport.key });
    const drawn = renderIsland(PhoneStart, before).tree().map(textOf);
    expect([...PLACE, "Riverside", "Summit", "Start match"].filter((words) => !drawn.includes(words)), "all of it is there, each in a line of its own").toEqual([]);
    const facts = within(before.card).filter((el) => el.type === "dt" || el.type === "dd").map(textOf);
    expect(facts[facts.indexOf("Match rules") + 1]).toBe(rules);
    before.start.press();
    expect(page.startScreen()!.start.asking, "no toss").toBe(false);
    await settle();
    expect(server.asked).toEqual(["core.start"]);
    expect(page.phone()).toMatchObject({ open: true });

    page.phone()!.onBack();
    expect(page.phone(), "the pad is still there, with its queue").toMatchObject({ open: false });
    const back = page.startScreen()!;
    expect(back).toMatchObject({ stage: "live", result: null, place: PLACE });
    expect(renderIsland(PhoneStart, back).tree().filter((el) => el.type === "button").map(textOf)).toEqual(["Continue scoring"]);
    back.onEnter();
    expect(page.phone()).toMatchObject({ open: true });
    await settle();
    expect(server.asked).toEqual(["core.start"]);
  });

  it("a step between the pad and the start screen keeps the focus in the frame, unless something there has it; a page that loads moves nothing", () => {
    accept("core.start");
    view.mode = "unknown";
    view.said = "start";
    const page = open();
    const frame = () => propsOf(page.island.tree()[0]!);
    const focus = vi.fn();
    let taken = false;
    (frame().ref as { current: unknown }).current = { focus, contains: () => taken, ownerDocument: { activeElement: null } };
    view.mode = "phone";
    page.island.rerender(props());
    expect(page.phone(), "loaded on the start screen").toMatchObject({ open: false });
    expect(focus, "and nothing was tapped yet").not.toHaveBeenCalled();
    page.startScreen()!.onEnter();
    page.island.rerender(props());
    expect(page.phone()).toMatchObject({ open: true });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(frame().tabIndex, "a script can focus it, Tab cannot").toBe(-1);
    page.phone()!.onBack();
    page.island.rerender(props());
    expect(focus).toHaveBeenCalledTimes(2);
    taken = true;
    page.startScreen()!.onEnter();
    page.island.rerender(props());
    expect(focus, "a question of the pad took it").toHaveBeenCalledTimes(2);
  });

  it.each([
    ["won", { kind: "win", winner: "H" }, "Riverside won"],
    ["abandoned", null, en["score.status.abandoned"]],
  ])("a match that is over (%s): Back shows the result, with the way to the score", (_, outcome, words) => {
    accept("core.start");
    server.outcome = outcome;
    const page = open(outcome === null ? { initialState: { ...stateNow(), status: "abandoned" } as PadProps["initialState"] } : {});
    page.phone()!.onBack();
    expect(page.startScreen()!.stage).toBe("over");
    expect(page.startScreen()!.result).toContain(words);
  });

  it("behind the start screen: a quick match's own page; on a division's link nothing, and the public page of the match, without this page's address", () => {
    const href = "/shared/acme/cup/open/fixtures/f1";
    let checked = 0;
    for (const status of ["scheduled", "in_play"]) {
      if (status === "in_play") accept("core.start");
      const fixture = { ...props().fixture, public_href: href };
      const link = open({ fixture });
      if (status === "in_play") link.phone()!.onBack();
      expect(link.startScreen()!.onBack, status).toBeNull();
      expect(propsOf(publicPage(link)!), status).toMatchObject({ href, target: "_blank", rel: "noopener noreferrer" });

      view.exit = vi.fn();
      const quick = open({ quickMatch: true });
      if (status === "in_play") quick.phone()!.onBack();
      expect(quick.startScreen()!.onBack, status).toBe(view.exit);
      expect(publicPage(quick), status).toBeUndefined();
      view.exit = null;
      checked += 1;
    }
    expect(checked).toBe(2);
  });
});

describe("Phone View, on a wide page", () => {
  const link = (page: ReturnType<typeof open>) => page.island.tree().find((el) => el.type === PhoneViewLink)?.props as Record<string, unknown> | undefined;

  it("a scoring link and a quick match have it: the start screen before the match starts, the pad after; the link's secret is in none of it", () => {
    let checked = 0;
    for (const quickMatch of [false, true]) {
      server.ledger = [];
      view.mode = "wide";
      expect(link(open({ quickMatch }))).toEqual({ place: "start", onDark: true });
      accept("core.start");
      const wide = open({ quickMatch });
      expect(link(wide)).toEqual({ place: "pad", onDark: true });
      const drawn = JSON.stringify(propsOf(renderIsland(PhoneViewLink, link(wide) as unknown as Parameters<typeof PhoneViewLink>[0]).tree()[0]!));
      expect(drawn, "premise: the anchor is what was read").toContain("?pad=open&view=phone");
      expect(drawn).not.toContain(props().token);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it.each([["field hockey", HOCKEY], ["ice hockey", ICE_HOCKEY]])("%s has it as well, before the start and after", (_name, sport) => {
    view.mode = "wide";
    expect(link(open({ sport }))).toMatchObject({ place: "start" });
    accept("core.start");
    expect(link(open({ sport }))).toMatchObject({ place: "pad" });
  });

  it("is only there where a phone would get the pad", () => {
    view.mode = "wide";
    accept("core.start");
    expect(link(open({ tvScan: true })), "premise: a court screen's scan has it while the match is on").toBeDefined();
    expect(link(open({ sport: tabletennis })), "no phone pad").toBeUndefined();
    expect(link(open({ initialViewOnly: "carried_forward" })), "nothing to score").toBeUndefined();
    view.mode = "phone";
    expect(link(open()), "on a phone").toBeUndefined();
    view.mode = "wide";
    server.outcome = { kind: "win", winner: "H" };
    expect(link(open({ tvScan: true })), "that scan died with the result").toBeUndefined();
  });
});

describe("scoring and the result", () => {
  it("the match details have the match and Open in app; the activity has what the pad's Undo cannot take back: the Start, or an entry this phone does not know", () => {
    accept("core.start");
    const { details, activityTop } = open().phone()!;
    for (const words of [...PLACE, "Court 2"]) expect(within(details).map(textOf)).toContain(words);
    expect(within(details).some((el) => el.type === OpenInAppRow)).toBe(true);
    expect(within(details).some((el) => el.type === TimeCallControl), "no time call in cricket").toBe(false);
    expect(rowIn(details, "device-void-mine")).toBeUndefined();
    expect(rowIn(activityTop, "device-void-mine")).toBeDefined();
    expect(String(propsOf(rowIn(activityTop, "device-void-which")!).className), "the line that names a player stays out of a replay").toContain("ph-no-capture");
    expect(within(activityTop).some((el) => el.type === OpenInAppRow)).toBe(false);

    accept("cricket.ball");
    expect(rowIn(open().phone()!.activityTop, "device-void-mine"), "recorded by this link on another phone").toBeDefined();
    view.remembered = ["ev-2"];
    expect(rowIn(open().phone()!.activityTop, "device-void-mine"), "the pad's own Undo takes it back").toBeUndefined();
  });

  it("a substitution is the pad's to take back while it is the newest entry that stands, and this page's again once another came after it", () => {
    accept("core.start");
    accept("core.lineup.substitution", {}, { id: "sub" });
    view.remembered = ["sub"];
    const offered = () => rowIn(open().phone()!.activityTop, "device-void-mine");
    expect(offered(), "the pad's own Undo takes it back").toBeUndefined();
    accept("football.goal", {}, { id: "theirs", device_link_id: "another-link" });
    expect(offered(), "the pad's Undo stops at somebody else's entry").toBeDefined();
  });

  it("a take-back the server refuses says so where it was pressed, and among the match details", async () => {
    accept("core.start");
    const page = open();
    const said = () => (["activityTop", "details"] as const).map((part) => within(page.phone()![part]).filter((el) => propsOf(el).role === "alert").length);
    expect(said()).toEqual([0, 0]);
    server.refuse = { type: "core.void", code: "WHATEVER" };
    (propsOf(rowIn(page.phone()!.activityTop, "device-void-mine")!).onClick as () => void)();
    await settle();
    expect(said()).toEqual([1, 1]);
  });

  it("a decided match keeps the pad full screen; from 768 up it is on today's page, for the scorecard cricket still takes", () => {
    accept("core.start");
    accept("cricket.ball");
    server.outcome = { winner: "H" };
    const page = open();
    expect(page.phone()).toMatchObject({ open: true });
    expect(page.today()).toMatchObject({ header: false, voidMine: false });
    expect(page.today().words).not.toContain(en[decidedKey(false, false, false)]);
    view.mode = "wide";
    const wide = open();
    expect(wide.pad()).toBeDefined();
    expect(wide.today()).toMatchObject({ header: true, voidMine: true });
    expect(wide.today().words).toContain(en[decidedKey(false, false, false)]);
  });

  it("a court screen's scan dies with the result, so nothing is full screen: today's page, with its pad in it, says how it ended", () => {
    accept("core.start");
    server.outcome = { winner: "H" };
    const page = open({ tvScan: true });
    expect(page.pad()).toBeDefined();
    expect(page.phone(), "no frame of its own on a page that is already there").toBeUndefined();
    expect(page.today().header).toBe(true);
    expect(page.today().words).toContain(en[decidedKey(false, true, false)]);
  });

  it("a pad that crashes gives the page back: the score, Void, Open in app and the reload, none of them in the frame that is gone", () => {
    accept("core.start");
    accept("cricket.ball");
    const page = open();
    expect(page.today()).toMatchObject({ header: false, voidMine: false });
    const boundary = page.island.tree().find((el) => el.type === ScoringErrorBoundary)!;
    new ScoringErrorBoundary(boundary.props as ConstructorParameters<typeof ScoringErrorBoundary>[0]).componentDidCatch();
    expect(page.today()).toMatchObject({ header: true, voidMine: true });
    expect(page.island.tree().some((el) => el.type === OpenInAppRow)).toBe(true);
    expect(page.phone()).toBeUndefined();
    expect(page.island.tree().some((el) => el.type === ScoringErrorBoundary), "its reload is on the page").toBe(true);
  });
});

describe("the match rules, among what the phone pad says of the match", () => {
  /** The longest line the server composes for cricket, in French: a Hundred knockout with a super over that may stay level. */
  const LONGEST = "100 balles par équipe, max. 20 balles par lanceur, super over, si l'égalité persiste, l'organisateur tranche";
  const pairs = (node: ReactNode) => {
    const facts = within(node).filter((el) => el.type === "dt" || el.type === "dd");
    return facts.flatMap((el, at) => (el.type === "dt" && textOf(el) === en["rulesStrip.format"] ? [facts[at + 1]!] : []));
  };
  const rule = (node: ReactNode) => pairs(node).map(textOf);

  it("the line the page was loaded with, whole, before the Start and in the match details; a guest's quick match too", () => {
    let checked = 0;
    for (const quickMatch of [false, true]) {
      server.ledger = [];
      const start = pairs(open({ formatLine: LONGEST, quickMatch }).startScreen()!.card);
      expect(start.map(textOf)).toEqual([LONGEST]);
      expect(String(propsOf(start[0]!).className), "it wraps, and is never cut").not.toMatch(/truncate|line-clamp|overflow-hidden/);
      accept("core.start");
      expect(rule(open({ formatLine: LONGEST, quickMatch }).phone()!.details)).toEqual([LONGEST]);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("a match the server has no line for has no row", () => {
    let checked = 0;
    for (const formatLine of [undefined, null, ""]) {
      server.ledger = [];
      expect(rule(open({ formatLine }).startScreen()!.card), String(formatLine)).toEqual([]);
      accept("core.start");
      expect(rule(open({ formatLine }).phone()!.details), String(formatLine)).toEqual([]);
      checked += 1;
    }
    expect(checked).toBe(3);
  });

  it("a Start refused because the rules were corrected: the corrected line takes the place of the one the page was loaded with", async () => {
    accept("cricket.toss", { wonBy: "H", elected: "bat" });
    const page = open({ formatLine: "20 overs a side", rulesVersion: 1 });
    expect(rule(page.startScreen()!.card)).toEqual(["20 overs a side"]);
    server.refuse = { type: "core.start", code: "FIXTURE_RULES_CHANGED" };
    server.rules = { cfg: cricket.variants.odi, rules_version: 2, format_line: "50 overs a side" };
    page.startScreen()!.start.press();
    await settle();
    expect(rule(page.startScreen()!.card)).toEqual(["50 overs a side"]);
    page.startScreen()!.start.press();
    await settle();
    expect(rule(page.phone()!.details), "and in the match details after it").toEqual(["50 overs a side"]);
  });

  it("a correction the pad has followed on its own takes the line's place in the match details, and one with no words takes the row away", () => {
    accept("core.start");
    const page = open({ formatLine: "20 overs a side", rulesVersion: 1 });
    const correct = (version: number, line: string | null) => (propsOf(page.pad()!).onRulesChanged as (version: number, line: string | null) => void)(version, line);
    correct(2, "10 overs a side");
    expect(rule(page.phone()!.details)).toEqual(["10 overs a side"]);
    correct(3, null);
    expect(rule(page.phone()!.details)).toEqual([]);
  });

  it("from 768 up the card before the Start does not have it", () => {
    view.mode = "wide";
    const page = open({ formatLine: LONGEST });
    expect(page.today().confirm, "rig: the card is there").toBe(true);
    expect(page.today().words).toContain("Court 2");
    expect(page.today().words).not.toContain(LONGEST);
    expect(rule(page.island.tree())).toEqual([]);
  });
});

describe("where nothing changes", () => {
  it("at 768 and up a cricket Start is the plain one, on today's page", async () => {
    view.mode = "wide";
    const page = open();
    expect(page.startScreen()).toBeUndefined();
    expect(page.today()).toMatchObject({ header: true, confirm: true });
    expect(page.outer()).toBe("space-y-4");
    (propsOf(page.today().start!).onClick as () => void)();
    expect(page.island.tree().some((el) => el.type === StartTossQuestion)).toBe(false);
    await settle();
    expect(server.asked).toEqual(["core.start"]);
    expect(page.pad()).toBeDefined();
    expect(page.today().voidMine).toBe(true);
  });

  it("a sport with no phone board keeps today's page on a phone, and hands its pad no frame", () => {
    for (const mode of ["phone", "unknown"] as const) {
      view.mode = mode;
      server.ledger = [];
      const before = open({ sport: tabletennis });
      expect(before.startScreen()).toBeUndefined();
      expect(before.today()).toMatchObject({ header: true, confirm: true });
      expect(before.outer()).toBe("space-y-4");
      accept("core.start");
      expect(open({ sport: tabletennis }).phone()).toBeUndefined();
    }
  });

  it("before the width is known a phone sees no layout at all, and a view-only screen, which has only one, is not hidden", () => {
    view.mode = "unknown";
    expect(open().outer()).toContain("max-md:invisible");
    expect(open().today().confirm, "today's page, as the server sends it").toBe(true);
    const viewOnly = open({ initialViewOnly: "carried_forward" });
    expect(viewOnly.outer()).toBe("space-y-4");
    view.mode = "phone";
    const shown = open({ initialViewOnly: "carried_forward" });
    expect(shown.today().header).toBe(true);
    expect(shown.startScreen()).toBeUndefined();
  });
});
