// The question the pad asks by itself, and the Players sheet: first the sheet alone, then real cricket through the REAL host
// (queue, transport, fold, context picks), so an answer here is the one the next ball carries. Cricket only, because it is the only
// skin that asks; nothing under test names it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../../module-client";
import type { QueueStore } from "../../../queue-store";
import { lineupPairFrom, personNamesFrom } from "../../../registry";
import { deviceLinkTransport } from "../../../transport";
import { HUMAN_FASTEST_REPEAT_MS } from "../../../use-pad-pipeline";
import { ContextStrip } from "../../context-strip";
import { GuidedSheet } from "../../guided-sheet";
import { PadHostV3, type PadHostV3Props } from "../../pad-host";
import { resolvePad } from "../../registry";
import { tiedWithSuperOver } from "../../__tests__/_cricket-fold";
import type { ContextSlot, TileSpec } from "../../types";
import { fitBoard } from "../fit-board";
import { InningsBoard } from "../innings-board";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import { PhoneSheet } from "../phone-sheet";
import { PhoneShell } from "../phone-shell";
import { PlayersSheet } from "../players-sheet";
import { QuestionSheet } from "../question-sheet";
import { QuestionTitle } from "../question-title";
import { TapGuard } from "../tap-guard";
import type { PhoneInningsBoard } from "../types";

vi.mock("../use-phone-pad", () => ({ usePhonePad: () => "phone" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: () => ({
    realtime: { setAuth: async () => {} },
    channel: () => {
      const channel = { on: () => channel, subscribe: (status: (s: string) => void) => (status("SUBSCRIBED"), channel), unsubscribe: () => {} };
      return channel;
    },
  }),
}));
// The real fold, answered with the same object for the same events (pad-host-open-sheet.test.tsx says why).
vi.mock("../../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../module-client")>();
  const seen = new Map<string, ReturnType<typeof actual.foldClientFacts>>();
  return {
    ...actual,
    foldClientFacts: (...args: Parameters<typeof actual.foldClientFacts>) => {
      const key = JSON.stringify([(args[0] as { key?: string }).key, args[1], args[2], args[3]]);
      if (!seen.has(key)) seen.set(key, actual.foldClientFacts(...args));
      return seen.get(key)!;
    },
  };
});

const en = (key: string, params?: Record<string, string | number>) => tRuntime(messages, key as MessageKey, params);
const undo: (() => void)[] = [];
// The clock a double press is judged on moves in `settle` only, by the pause a person leaves between two taps: six dots are six balls.
beforeEach(() => void vi.useFakeTimers({ toFake: ["performance"] }));
afterEach(() => {
  for (const f of undo.splice(0)) f();
  vi.useRealTimers();
});
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise<void>((r) => setTimeout(r, 0));
  vi.advanceTimersByTime(HUMAN_FASTEST_REPEAT_MS);
};
const press = (el: ReactElement | undefined) => {
  expect(el, "there is something to tap").toBeDefined();
  expect(propsOf(el!).disabled ?? false, "and it can be tapped").toBe(false);
  (propsOf(el!).onClick as () => void)();
};
const by = (tree: readonly ReactElement[], attr: string, value: string) => tree.find((e) => propsOf(e)[attr] === value);

// ---------------------------------------------------------------------------------------------------------------- the sheet alone

const NAMES = { a: "Ada", b: "Bea", c: "Cid" };
const slot = (id: string, over: Partial<ContextSlot> = {}): ContextSlot => ({ id, label: `pad.cricket.context.${id}`, pool: "all", required: true, candidates: ["a", "b", "c"], ...over });
const POOL = { squad: { players: [] } } as never;
function mountQuestion(slots: ContextSlot[], preselect: Record<string, string> = {}, onUndo: (() => void) | null = () => {}, onClose?: () => void) {
  const picked: [string, string][] = [];
  const props = { question: { id: "q", title: "Who?", slots: slots.map(({ id }) => id), preselect }, slots, pool: POOL, personNames: NAMES, figures: new Map([["c", "1.0-4-0"]]), t: en, onSelect: (s: string, p: string) => void picked.push([s, p]), onUndo, onClose };
  const island = renderIsland(QuestionSheet as (p: typeof props) => ReactNode, props);
  undo.push(() => island.unmount());
  const row = (id: string) => by(island.tree(), "data-candidate-id", id);
  const control = (role: string) => by(island.tree(), "data-role", role);
  const update = (next: ContextSlot[]) => island.rerender({ ...props, slots: next });
  return { island, picked, row, control, update, html: () => renderToStaticMarkup(island.tree()[0]!) };
}

describe("the question sheet", () => {
  it("one slot: a blocked name is disabled with its reason, a tap on another answers, and a second tap on him answers nothing", () => {
    const sheet = mountQuestion([slot("bowler", { blocked: { b: "Bowled the last over" } })]);
    expect(propsOf(sheet.row("b")!).disabled).toBe(true);
    expect(sheet.html()).toMatch(/Bea.*Bowled the last over/);
    expect(sheet.html(), "what he has done so far, to choose by").toMatch(/Cid.*1\.0-4-0/);
    expect(sheet.control("phone-question-confirm"), "one tap is the whole answer").toBeUndefined();
    press(sheet.row("c"));
    press(sheet.row("c"));
    expect(sheet.picked).toEqual([["bowler", "c"]]);
  });

  it("two slots: the picks are marked and nothing is sent until they are confirmed, once", () => {
    const sheet = mountQuestion([slot("striker"), slot("nonStriker")], { striker: "a", nonStriker: "b" });
    expect(sheet.html()).toMatch(/Striker<\/span>[^]*?Ada/);
    press(sheet.row("c"));
    expect(sheet.picked).toEqual([]);
    press(sheet.control("phone-question-confirm"));
    press(sheet.control("phone-question-confirm"));
    expect(sheet.picked).toEqual([["striker", "c"], ["nonStriker", "b"]]);
  });

  it("two slots: picking the other one's name trades the two", () => {
    const sheet = mountQuestion([slot("striker"), slot("nonStriker")], { striker: "a", nonStriker: "b" });
    press(sheet.row("b"));
    press(sheet.control("phone-question-confirm"));
    expect(sheet.picked).toEqual([["striker", "b"], ["nonStriker", "a"]]);
  });

  it("a blocked name is never marked, and Confirm waits for every slot", () => {
    const sheet = mountQuestion([slot("striker", { blocked: { a: "Cannot play" } }), slot("nonStriker")], { striker: "a", nonStriker: "b" });
    expect(propsOf(sheet.control("phone-question-confirm")!).disabled).toBe(true);
    press(sheet.row("c"));
    press(sheet.control("phone-question-confirm"));
    expect(sheet.picked).toEqual([["striker", "c"], ["nonStriker", "b"]]);
  });

  it("one slot with a name marked: that is confirmed too, and another tap only moves the mark", () => {
    const sheet = mountQuestion([slot("striker")], { striker: "b" });
    expect(propsOf(sheet.row("b")!)["aria-pressed"]).toBe(true);
    press(sheet.row("c"));
    expect(sheet.picked).toEqual([]);
    press(sheet.control("phone-question-confirm"));
    expect(sheet.picked).toEqual([["striker", "c"]]);
  });

  it("a pick that stops being offered, or is blocked, while the question is open is dropped: Confirm waits for a new one", () => {
    const sheet = mountQuestion([slot("striker"), slot("nonStriker")], { striker: "a", nonStriker: "b" });
    for (const over of [{ candidates: ["b", "c"] }, { blocked: { a: "Cannot play" } }] satisfies Partial<ContextSlot>[]) {
      sheet.update([slot("striker", over), slot("nonStriker")]);
      expect(propsOf(sheet.control("phone-question-confirm")!).disabled).toBe(true);
      expect(sheet.html()).not.toMatch(/Ada<\/span><span[^>]*>Striker/);
    }
    press(sheet.row("c"));
    press(sheet.control("phone-question-confirm"));
    expect(sheet.picked).toEqual([["striker", "c"], ["nonStriker", "b"]]);
  });

  it("a number stands before its name and a word of the slot's own beside it, but for what the board knows of him; a slot without them has neither", () => {
    const sheet = mountQuestion([slot("bowler", { candidateMeta: { a: { lead: "7", tag: "Second go" }, c: { lead: "10", tag: "Second go" } }, blocked: { b: "Not now" } })]);
    const texts = (from: typeof sheet) => ["a", "b", "c"].map((id) => textOf(from.row(id)!).replace(/\s+/g, " ").trim());
    expect(texts(sheet)).toEqual(["7 Ada Second go", "Bea Not now", "10 Cid 1.0-4-0"]);
    expect(texts(mountQuestion([slot("bowler")]))).toEqual(["Ada", "Bea", "Cid 1.0-4-0"]);
  });

  it("Undo is on it, and is disabled when there is nothing of this scorer's to take back", () => {
    const back = vi.fn();
    press(mountQuestion([slot("bowler")], {}, back).control("phone-question-undo"));
    expect(back).toHaveBeenCalledTimes(1);
    expect(propsOf(mountQuestion([slot("bowler")], {}, null).control("phone-question-undo")!).disabled).toBe(true);
  });
});

describe("a question the scorer opened", () => {
  it("has Close in the place of Undo, no title of its own, and marks who it is now; the pad's own question is as it was", () => {
    const close = vi.fn();
    const own = mountQuestion([slot("bowler", { personId: "a" })], {}, () => {}, close);
    expect(own.control("phone-question-undo")).toBeUndefined();
    expect(own.html(), "the sheet around it has the title").not.toContain("<h2");
    expect(own.html(), "it was opened from More").not.toContain('data-key="more"');
    expect(["a", "b", "c"].map((id) => propsOf(own.row(id)!)["aria-current"])).toEqual([true, undefined, undefined]);
    press(own.control("phone-question-close"));
    expect(close).toHaveBeenCalledTimes(1);
    expect(own.picked).toEqual([]);

    const asked = mountQuestion([slot("bowler")]);
    expect(asked.control("phone-question-close")).toBeUndefined();
    expect(asked.html()).toContain("<h2");
  });

  it("a pick nobody has to make is taken off by a tap on it, once, and says so; one that is needed is answered again, as before", () => {
    const free = mountQuestion([slot("bowler", { personId: "c", required: false })], {}, () => {}, () => {});
    expect(textOf(free.row("c")!), "in the place of what he has done").toMatch(/Cid\s*Clear$/);
    expect(["a", "b"].map((id) => textOf(free.row(id)!))).toEqual(["Ada", "Bea"]);
    press(free.row("c"));
    press(free.row("c"));
    expect(free.picked).toEqual([["bowler", ""]]);

    const needed = mountQuestion([slot("bowler", { personId: "c" })], {}, () => {}, () => {});
    expect(textOf(needed.row("c")!)).not.toContain("Clear");
    press(needed.row("c"));
    expect(needed.picked).toEqual([["bowler", "c"]]);
  });

  it("the second tap of a double on another name does not take him off again", () => {
    const sheet = mountQuestion([slot("bowler", { personId: "a", required: false })], {}, () => {}, () => {});
    press(sheet.row("b"));
    sheet.update([slot("bowler", { personId: "b", required: false })]);
    press(sheet.row("b"));
    expect(sheet.picked).toEqual([["bowler", "b"]]);
  });

  it("does not mark a pick that may no longer be one", () => {
    const sheet = mountQuestion([slot("bowler", { personId: "b", blocked: { b: "Bowled the last over" } })]);
    expect(propsOf(sheet.row("b")!)["aria-current"]).toBeUndefined();
  });
});

// --------------------------------------------------------------------------------------------------- cricket through the real host

const HOME = "11111111-1111-4111-8111-111111111111";
const AWAY = "22222222-2222-4222-8222-222222222222";
const player = (side: string, i: number) => `${side.slice(0, 8)}-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`;
const H = (i: number) => player(HOME, i);
const A = (i: number) => player(AWAY, i);
const ELEVEN = Array.from({ length: 11 }, (_, i) => i + 1);
const side = (id: string, name: string, p: string): SideInfo => {
  const member = (i: number) => ({ person_id: player(id, i), full_name: `${p}${i}` });
  return { id, name, members: ELEVEN.map(member), lineup: ELEVEN.map((i) => ({ ...member(i), slot: "starting", order_no: i, roles: [], position_key: null })) } as unknown as SideInfo;
};
const SIDES = [side(HOME, "Riverside", "Home "), side(AWAY, "Summit", "Away ")] as const;
const MODULE = builtinModules.find((m) => m.key === "cricket")!;
const env = (seq: number, type: string, payload: unknown): EventEnvelope => ({ id: `e-${seq}`, fixtureId: "fx-1", seq, type, payload, recordedAt: "2026-12-21T10:00:00.000Z", recordedBy: null });
const START = env(1, "core.start", {});
const TOTAL = (seq: number, runs: number) => env(seq, "cricket.innings.summary", { runs, wickets: 3, legalBalls: 120 });

let n = 0;
/** `silent`: a server that takes an entry and does not answer. */
function mountCricket(initialEvents: EventEnvelope[] = [START], cfg?: PadHostV3Props["cfg"], { silent = false } = {}) {
  const sent: { type: string; payload: Record<string, unknown> }[] = [];
  // A server that keeps what it is sent and gives it back, as the pad reads it.
  const ledger = initialEvents.map(({ id, seq, type, payload, recordedAt }) => ({ id, fixture_id: "fx-1", seq, type, payload, recorded_at: recordedAt, recorded_by: null, device_link_id: null as string | null, voids_event_id: null as string | null }));
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const reply = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200 });
    if (init?.method === "POST") {
      const { type, payload } = JSON.parse(String(init.body));
      sent.push({ type, payload });
      if (silent) return new Promise<Response>(() => {});
      const row = { ...ledger[0]!, id: `s-${ledger.length + 1}`, seq: ledger.length + 1, type, payload, device_link_id: "dl-1", voids_event_id: type === "core.void" ? payload.event_id : null };
      ledger.push(row);
      return reply({ event_id: row.id, seq: row.seq, state_summary: null, outcome: null, status: "in_play" });
    }
    const url = new URL(String(input), "http://test");
    if (url.pathname.endsWith("/state")) return reply({ status: "in_play", last_seq: ledger.length, state: null, summary: null, outcome: null });
    return reply(ledger.filter(({ seq }) => seq > Number(url.searchParams.get("since_seq") ?? 0)));
  }) as typeof fetch;
  const sport = resolveModuleClient("cricket", MODULE.version);
  const props: PadHostV3Props = {
    module: sport,
    cfg: cfg ?? sport.configSchema.parse({}),
    stageKind: null,
    canOrganise: false,
    entrantNames: { home: "Riverside", away: "Summit" },
    sideWords: {},
    fixtureId: "fx-1",
    lineups: lineupPairFrom(...SIDES),
    identity: { recordedBy: null, deviceLinkId: "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn }),
    entitlements: {},
    initialEvents,
    queueDbName: `question-${++n}`,
    skin: resolvePad("cricket", en),
    auth: { kind: "device_link", token: "dl_secret" },
    personNames: personNamesFrom(...SIDES),
    phone: { open: true, onBack: () => {} },
  };
  const island = renderIsland(PadHostV3, props);
  undo.push(() => island.unmount());
  const pad = () => propsOf(island.tree().find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
  /** The phone's own state, live over the host's newest props. */
  const phone = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, pad());
  undo.push(() => phone.unmount());
  const tree = () => (phone.rerender(pad()), phone.tree());
  const find = (type: unknown) => tree().find((e) => e.type === type);
  /** The question on the screen, with its own state live, and what the scorer can do with it. */
  const question = () => {
    const el = find(QuestionSheet);
    if (el === undefined) return null;
    const own = renderIsland(QuestionSheet as (p: never) => ReactNode, propsOf(el) as never);
    undo.push(() => own.unmount());
    // Its top is a part of its own, with nothing to remember.
    const parts = () => own.tree().flatMap((e) => (e.type === QuestionTitle ? walk(QuestionTitle(e.props as Parameters<typeof QuestionTitle>[0])) : [e]));
    return { title: (propsOf(el).question as { title: string }).title, row: (id: string) => by(own.tree(), "data-candidate-id", id), tap: (attr: string, value: string) => press(by(parts(), attr, value)) };
  };
  const key = (id: string) => press(by(tree(), "data-key", id));
  /** The row of an engine action in More's own list, which the host draws. */
  const openMore = (type: string) => (propsOf(pad().moreList(() => {}) as ReactElement).onOpenSheet as (type: string) => boolean)(type);
  /** Answers the open guided sheet step by step: each answer is a choice's or a person's id. `seen` runs after each. */
  const guided = (answers: readonly string[], seen: () => void = () => {}) => {
    const own = renderIsland(GuidedSheet as (p: never) => ReactNode, propsOf(find(GuidedSheet)!) as never);
    undo.push(() => own.unmount());
    for (const answer of answers) {
      press(by(own.tree(), "data-choice-option-id", answer) ?? by(own.tree(), "data-candidate-id", answer));
      seen();
    }
  };
  return { sent, pad, tree, find, question, key, openMore, guided, html: () => (tree(), renderToStaticMarkup(createElement(PhonePad, pad()))) };
}

describe("cricket's questions through the real pad", () => {
  it("confirmed openers and a picked bowler are the people of the first ball; Undo of it forgets them and asks again", async () => {
    const pad = mountCricket();
    await settle();
    expect(pad.question()!.title).toBe("Innings 1: who opens for Riverside?");
    expect(propsOf(by(pad.tree(), "data-key", "run1")!).disabled, "no ball under the question").toBe(true);
    pad.question()!.tap("data-role", "phone-question-confirm");
    expect(pad.question()!.title, "the next question at once, with nothing between").toBe("Innings 1: who bowls first?");
    pad.question()!.tap("data-candidate-id", A(11));
    expect(pad.find(PhoneSheet), "every question answered").toBeUndefined();
    expect(pad.sent, "a pick is not an entry").toEqual([]);

    pad.key("run1");
    expect(pad.question(), "no question between the ball and its fold").toBeNull();
    await settle();
    expect(pad.sent).toHaveLength(1);
    expect(pad.sent[0]).toMatchObject({ type: "cricket.ball", payload: { striker: H(1), nonStriker: H(2), bowler: A(11), over: 0, ballInOver: 1 } });
    expect(pad.question()).toBeNull();

    pad.key("undo");
    await settle();
    expect(pad.sent.map(({ type }) => type)).toEqual(["cricket.ball", "core.void"]);
    expect(pad.question()!.title).toBe("Innings 1: who opens for Riverside?");
  });

  it("the sixth ball asks who bowls next with that over's bowler blocked, and Undo from there takes the ball back", async () => {
    const pad = mountCricket();
    await settle();
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.question()!.tap("data-candidate-id", A(11));
    for (let ball = 1; ball <= 6; ball++) {
      expect(pad.question(), `before ball ${ball}`).toBeNull();
      pad.key("run0");
      await settle();
    }
    expect(pad.sent).toHaveLength(6);
    expect(pad.question()!.title).toBe("Over 1 done. Who bowls next?");
    const { previous, facts } = pad.pad().spec!.board as PhoneInningsBoard;
    expect(previous, "the over just bowled, read from the pad's own ledger").toMatchObject({ label: "Over 1, Away 11", total: "0 runs", chips: { length: 6 } });
    expect(facts.map(({ label, value }) => [label, value])).toEqual([["Partnership", "0 (6)"], ["Last wicket", "None"], ["Extras", "0"]]);
    expect(propsOf(pad.question()!.row(A(11))!).disabled).toBe(true);
    pad.question()!.tap("data-role", "phone-question-undo");
    await settle();
    expect(pad.question(), "five balls bowled, the over goes on").toBeNull();
    expect(pad.html()).toContain("0.5 overs");
  });

  it("More and the bar stay usable: the question has a More of its own, and closing More or a sheet of the bar returns to the question", async () => {
    const pad = mountCricket();
    await settle();
    expect(propsOf(pad.find(PhoneSheet)!).onDismiss, "it must be answered").toBeNull();
    const ways = [() => pad.question()!.tap("data-key", "more"), () => (propsOf(pad.find(PhoneShell)!).onDetails as () => void)(), () => (propsOf(pad.find(PhoneShell)!).onActivity as () => void)()];
    const titles = ways.map((open) => {
      open();
      expect(pad.question()).toBeNull();
      const { title, onDismiss } = propsOf(pad.find(PhoneSheet)!) as { title: string; onDismiss: () => void };
      onDismiss();
      expect(pad.question(), title).not.toBeNull();
      return title;
    });
    expect(titles).toEqual([en("pad.host.moreTitle"), "Match details", "Activity"]);

    // With nothing in More the question does not lead there.
    const { spec, ...props } = pad.pad();
    const sheet = (over: Partial<PhonePadProps>) => renderToStaticMarkup(<PhonePad {...props} spec={spec} {...over} />).split('data-role="phone-sheet"')[1]!;
    expect(sheet({})).toContain('data-key="more"');
    expect(sheet({ tiles: [], moreActions: [], spec: { ...spec!, extraActions: [] } })).not.toContain('data-key="more"');
  });

  it("every other sheet goes first, and so does a tap still held for its detail", async () => {
    const pad = mountCricket();
    await settle();
    const title = (over: Partial<PhonePadProps>) => {
      const own = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, { ...pad.pad(), ...over });
      const sheet = own.tree().find((e) => e.type === PhoneSheet);
      own.unmount();
      return sheet === undefined ? null : propsOf(sheet).title;
    };
    const content = { title: "First", body: null };
    expect(title({ ending: { ...content, answerable: true } })).toBe("First");
    expect(title({ choice: content })).toBe("First");
    expect(title({ openSheet: { kind: "guided", key: "wicket" }, guided: () => "Wicket" })).toBe(en("pad.cricket.action.wicket"));
    expect(title({ held: { id: "h" }, detail: "Dock" })).toBeNull();
    expect(title({ held: { id: "h" }, onAsk: () => {} })).toBeNull();
    expect(title({ held: null, onAsk: () => {} }), "one that was sent holds nothing up").toBe(title({}));
    expect(title({})).toBe("Innings 1: who opens for Riverside?");
  });
});

describe("a wicket in a super over through the real pad", () => {
  /** Both sides made six in their one over. Summit, who batted second, bat first in the super over, and Home 11 bowls it. */
  async function superOver() {
    const six = (seq: number) => env(seq, "cricket.innings.summary", { runs: 6, wickets: 0, legalBalls: 6 });
    const pad = mountCricket([START, six(2), six(3)], tiedWithSuperOver());
    await settle();
    expect(pad.question()!.title).toBe("Super over: who opens for Summit?");
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.question()!.tap("data-candidate-id", H(11));
    return pad;
  }
  const wicket = async (pad: Awaited<ReturnType<typeof superOver>>, ...answers: string[]) => {
    pad.key("wicket");
    pad.guided(answers);
    await settle();
  };

  it("the batter the wicket named faces the next ball, though he is not next in the order", async () => {
    const pad = await superOver();
    await wicket(pad, "bowled", A(7));
    expect(pad.sent.at(-1)!.payload).toMatchObject({ striker: A(1), wicket: { out: A(1), incoming: A(7) } });
    expect(pad.question()!.title).toBe("Who walks in?");
    expect(propsOf(pad.question()!.row(A(7))!)["aria-pressed"], "his answer is marked").toBe(true);
    pad.question()!.tap("data-role", "phone-question-confirm");
    expect(pad.question()).toBeNull();
    pad.key("run0");
    await settle();
    expect(pad.sent).toHaveLength(2);
    expect(pad.sent[1]).toMatchObject({ type: "cricket.superover.ball", payload: { striker: A(7), nonStriker: A(2) } });
    expect(pad.pad().refusal).toBeNull();
  });

  it("Undo of that wicket puts the batter back with no question, and the next wicket marks its own answer", async () => {
    const pad = await superOver();
    await wicket(pad, "bowled", A(7));
    pad.question()!.tap("data-role", "phone-question-undo");
    await settle();
    expect(pad.sent.map(({ type }) => type)).toEqual(["cricket.superover.ball", "core.void"]);
    // The openers and the bowler were forgotten with the first ball of the innings.
    expect(pad.question()!.title).toBe("Super over: who opens for Summit?");
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.question()!.tap("data-candidate-id", H(11));
    pad.key("run0");
    await settle();
    await wicket(pad, "bowled", A(5));
    expect(propsOf(pad.question()!.row(A(5))!)["aria-pressed"]).toBe(true);
    expect(propsOf(pad.question()!.row(A(7))!)["aria-pressed"]).toBe(false);
    pad.question()!.tap("data-role", "phone-question-undo");
    await settle();
    expect(pad.question(), "one ball bowled and the opener still in").toBeNull();
    pad.key("run1");
    await settle();
    expect(pad.sent.at(-1)!.payload).toMatchObject({ striker: A(1), nonStriker: A(2), ballInOver: 2 });
  });

  it("More, reached over the question, records no ball either: nobody has said who faces it", async () => {
    const pad = await superOver();
    await wicket(pad, "bowled", A(7));
    const openMore = () => pad.question()!.tap("data-key", "more");
    const row = (id: string) => propsOf(by(pad.tree(), "data-more", id)!).disabled;
    openMore();
    const ballTiles = pad.pad().tiles.filter(({ id, action }) => "event" in action && action.event.type === "cricket.superover.ball" && by(pad.tree(), "data-more", id) !== undefined).map(({ id }) => id);
    expect(ballTiles.length, "tiles in More that record a ball").toBeGreaterThan(0);
    for (const id of ballTiles) expect(row(id), id).toBe(true);
    pad.pad().onCloseSheet();
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.key("more");
    for (const id of ballTiles) expect(row(id), `${id} once he is confirmed`).toBe(false);
  });

  it("More has no row for what no super over takes, before its first ball and after it; an innings has them", async () => {
    const NEVER = ["review", "retire", "inningsClose", "overSummary"];
    const rows = (pad: ReturnType<typeof mountCricket>) => pad.tree().flatMap((e) => (propsOf(e)["data-more"] as string | undefined) ?? []);
    const innings = mountCricket();
    await settle();
    innings.question()!.tap("data-key", "more");
    expect(rows(innings)).toEqual(expect.arrayContaining(NEVER));

    const pad = await superOver();
    let checked = 0;
    for (const when of ["before the first ball", "after it"]) {
      pad.key("more");
      expect(rows(pad), `${when}: what it does take`).toContain("extra-penalty");
      expect(rows(pad).filter((id) => NEVER.includes(id)), when).toEqual([]);
      expect(pad.pad().tiles.find(({ id }) => id === "review"), "today's pad still has it, greyed").toMatchObject({ disabled: true });
      pad.pad().onCloseSheet();
      pad.key("run0");
      await settle();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the second wicket ends the innings: nobody walks in, the other side opens", async () => {
    const pad = await superOver();
    await wicket(pad, "bowled", A(7));
    pad.question()!.tap("data-role", "phone-question-confirm");
    await wicket(pad, "bowled");
    expect(pad.sent.at(-1)!.payload).toMatchObject({ striker: A(7), wicket: { out: A(7) } });
    expect(pad.question()!.title).toBe("Super over: who opens for Riverside?");
  });

  it("a guided sheet's next step takes no second tap: the guard is new at every step, and at nothing else", async () => {
    const pad = await superOver();
    pad.key("wicket");
    const guard = () => pad.tree().find((e) => e.type === TapGuard)!.key;
    const seen = [guard()];
    expect(guard(), "still the same while nothing changes").toBe(seen[0]);
    pad.guided(["bowled"], () => seen.push(guard()));
    expect(new Set(seen).size).toBe(2);
  });
});

/** The buttons on the board, as it is drawn at a height. */
const boardButtons = (pad: ReturnType<typeof mountCricket>, height = 568) => {
  const own = renderIsland(InningsBoard as (p: Parameters<typeof InningsBoard>[0]) => ReactNode, { ...(propsOf(pad.find(InningsBoard)!) as unknown as Parameters<typeof InningsBoard>[0]), fit: fitBoard(height) });
  undo.push(() => own.unmount());
  return own.tree().filter((e) => e.type === "button");
};

describe("Change bowler, in More, through the real pad", () => {
  /** The rows of More that are not today's own list: the frame draws these itself. */
  const row = (pad: ReturnType<typeof mountCricket>) => by(pad.tree(), "data-more", "changeBowler");
  const change = (pad: ReturnType<typeof mountCricket>) => {
    pad.key("more");
    press(row(pad));
  };
  const bowler = (pad: ReturnType<typeof mountCricket>) => pad.pad().context!.spec.slots.find(({ id }) => id === "bowler")!.personId;
  const sheet = (pad: ReturnType<typeof mountCricket>) => pad.find(PhoneSheet);
  async function openersAndBowler() {
    const pad = mountCricket();
    await settle();
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.question()!.tap("data-candidate-id", A(11));
    return pad;
  }

  it("before the first ball: asks again, records nothing, and the next ball is the new bowler's", async () => {
    const pad = await openersAndBowler();
    pad.key("more");
    expect(textOf(row(pad)!)).toBe(en("pad.cricket.action.bowlerChange"));
    press(row(pad));
    expect(pad.question()!.title).toBe("Innings 1: who bowls first?");
    expect(propsOf(sheet(pad)!).title, "the sheet has the title, so the question does not draw it again").toBe("Innings 1: who bowls first?");
    expect(pad.html()).not.toContain('data-role="phone-question-undo"');
    expect(propsOf(pad.question()!.row(A(11))!)["aria-current"], "who it is now").toBe(true);
    expect(propsOf(pad.question()!.row(A(10))!)["aria-current"]).toBeUndefined();

    pad.question()!.tap("data-candidate-id", A(10));
    expect(sheet(pad), "one tap answers it").toBeUndefined();
    expect(bowler(pad)).toBe(A(10));
    await settle();
    expect(pad.sent, "a pick is not an entry").toEqual([]);
    pad.key("run1");
    await settle();
    expect(pad.sent).toHaveLength(1);
    expect(pad.sent[0]).toMatchObject({ type: "cricket.ball", payload: { bowler: A(10), striker: H(1), nonStriker: H(2) } });
    expect(pad.pad().refusal).toBeNull();
  });

  it("closed without an answer, by its button or by a tap outside, he stays", async () => {
    const pad = await openersAndBowler();
    const ways = [() => pad.question()!.tap("data-role", "phone-question-close"), () => (propsOf(sheet(pad)!).onDismiss as () => void)()];
    for (const leave of ways) {
      change(pad);
      expect(sheet(pad)).toBeDefined();
      leave();
      expect(sheet(pad)).toBeUndefined();
    }
    pad.key("run0");
    await settle();
    expect(pad.sent[0]!.payload).toMatchObject({ bowler: A(11) });
  });

  it("a ball bowled meanwhile takes the question away, and Undo of that ball does not bring it back", async () => {
    const pad = await openersAndBowler();
    change(pad);
    // Not a tap on this phone, whose keys are covered: as if from the other device.
    const run = pad.pad().tiles.find(({ id }) => id === "run0")!;
    pad.pad().onAction(run.action);
    await settle();
    expect(pad.sent).toHaveLength(1);
    expect(sheet(pad)).toBeUndefined();
    pad.key("undo");
    await settle();
    expect(pad.question()!.title, "the pad's own question: the picks went with the ball").toBe("Innings 1: who opens for Riverside?");
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.question()!.tap("data-candidate-id", A(11));
    expect(sheet(pad), "the one the scorer had open is not").toBeUndefined();
  });

  it("after an over: who is on may be changed until he has bowled, and nobody who may not bowl can be picked", async () => {
    const pad = await openersAndBowler();
    for (let ball = 0; ball < 6; ball++) {
      pad.key("run0");
      await settle();
    }
    expect(pad.question()!.title, "premise: the pad asks by itself first").toBe("Over 1 done. Who bowls next?");
    pad.question()!.tap("data-candidate-id", A(10));
    change(pad);
    expect(pad.question()!.title).toBe("Over 1 done. Who bowls next?");
    expect(propsOf(pad.question()!.row(A(11))!).disabled, "he bowled the last one").toBe(true);
    pad.question()!.tap("data-candidate-id", A(9));
    expect(bowler(pad)).toBe(A(9));
  });

  it("after a ball of the over: the engine's own change in its place, who and then why, and one entry", async () => {
    const pad = await openersAndBowler();
    pad.key("run1");
    await settle();
    pad.key("more");
    expect(row(pad), "the pad's own row is gone").toBeUndefined();
    const { labelKey, type } = pad.pad().moreActions.find((action) => action.type === "cricket.bowler.change")!;
    expect(labelKey.key, "and the list has one by the same name").toBe("pad.cricket.action.bowlerChange");
    pad.openMore(type);
    expect(propsOf(sheet(pad)!).title).toBe(en("pad.cricket.action.bowlerChange"));
    pad.guided([A(9), "incapacitated"]);
    await settle();
    expect(pad.sent.map(({ type }) => type)).toEqual(["cricket.ball", "cricket.bowler.change"]);
    expect(pad.sent[1]!.payload).toEqual({ bowler: A(9), reason: "incapacitated" });
    expect(sheet(pad)).toBeUndefined();
    expect(bowler(pad)).toBe(A(9));
    pad.key("run0");
    await settle();
    expect(pad.sent[2]!.payload).toMatchObject({ bowler: A(9), over: 0, ballInOver: 2 });
    expect(pad.pad().refusal).toBeNull();
  });

  it("is not in More while nobody can be picked for", async () => {
    const pad = await openersAndBowler();
    pad.key("more");
    const listed = (over: Partial<PhonePadProps>) => {
      const own = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, { ...pad.pad(), ...over });
      const found = by(own.tree(), "data-more", "changeBowler");
      own.unmount();
      return found !== undefined;
    };
    expect(listed({})).toBe(true);
    expect(listed({ context: null })).toBe(false);
  });
});

describe("the Players sheet", () => {

  it("the score and the players both open it, with today's picks in it, and neither acts under a sheet", async () => {
    const pad = mountCricket();
    await settle();
    expect(boardButtons(pad).length).toBeGreaterThan(0);
    expect(boardButtons(pad).every((e) => propsOf(e).disabled === true), "a question is open").toBe(true);
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.question()!.tap("data-candidate-id", A(11));
    pad.key("run1");
    await settle();
    expect(boardButtons(pad)).toHaveLength(2);
    for (const button of boardButtons(pad)) {
      expect(propsOf(button)["aria-label"]).toBe("Players");
      press(button);
      expect(pad.find(PlayersSheet)).toBeDefined();
      (propsOf(pad.find(PhoneSheet)!).onDismiss as () => void)();
      expect(pad.find(PlayersSheet)).toBeUndefined();
    }
    press(boardButtons(pad)[0]);
    const { groups, picks } = propsOf(pad.find(PlayersSheet)!) as unknown as Parameters<typeof PlayersSheet>[0];
    expect(groups.map(({ heading }) => heading)).toEqual(["Batting", "Yet to bat", "Bowling"]);
    const strip = picks as ReactElement;
    expect(strip.type).toBe(ContextStrip);
    (propsOf(strip).onSelect as PhonePadProps["onSelect"])("striker", H(2));
    expect(pad.pad().context!.spec.slots.find(({ id }) => id === "striker")!.personId, "a pick here is the pad's").toBe(H(2));
  });

  /** What the sheet on the screen has above the picks, as text with a bar between its parts. */
  const top = (pad: ReturnType<typeof mountCricket>) => {
    const sheet = pad.find(PlayersSheet);
    expect(sheet, "Players is open").toBeDefined();
    const drawn = renderToStaticMarkup(sheet!);
    const picks = drawn.indexOf('<div class="phone-borrowed">');
    expect(picks, "the picks are under it").toBeGreaterThan(0);
    return drawn.slice(0, picks).replace(/<[^>]+>/g, "|").split("|").filter(Boolean).join("|");
  };
  /** The same figures as the board holds them. */
  const onTheBoard = (pad: ReturnType<typeof mountCricket>) => {
    const { previous, facts } = pad.pad().spec!.board as PhoneInningsBoard;
    return [...(previous === null ? [] : [previous.label, previous.total, ...previous.chips.map(({ text }) => text)]), ...facts.flatMap(({ label, who, value }) => [label, ...(who === undefined ? [] : [who]), value])].join("|");
  };

  it("starts with the match detail, and it follows a ball, an Undo and a pick while the sheet is open", async () => {
    const pad = mountCricket();
    await settle();
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.question()!.tap("data-candidate-id", A(11));
    press(boardButtons(pad)[0]);
    expect(top(pad), "before the first ball there is none").toBe("");
    // Not taps on this phone, whose keys are covered: as if from another device.
    const bowl = async (id: string) => {
      pad.pad().onAction(pad.pad().tiles.find((tile) => tile.id === id)!.action);
      await settle();
    };
    await bowl("run1");
    expect(top(pad)).toBe("Partnership|1 (1)|Last wicket|None|Extras|0");
    for (const id of ["run4", "run0", "run0", "run0", "run6"]) await bowl(id);
    // The over is done, so the pad's own question is on top. Players is still there once it is answered.
    pad.question()!.tap("data-candidate-id", A(10));
    expect(top(pad)).toBe("Over 1, Away 11|11 runs|1|4|·|·|·|6|Partnership|11 (6)|Last wicket|None|Extras|0");
    await bowl("run2");
    expect(top(pad)).toBe("Over 1, Away 11|11 runs|1|4|·|·|·|6|Partnership|13 (7)|Last wicket|None|Extras|0");
    pad.pad().onUndo!();
    await settle();
    pad.question()!.tap("data-candidate-id", A(9));
    const before = top(pad);
    expect(before).toContain("|Partnership|11 (6)|");
    expect(before).toBe(onTheBoard(pad));
    const onStrike = () => (pad.pad().spec!.board as PhoneInningsBoard).people.find(({ mark }) => mark === "on")!.id;
    const striker = onStrike();
    const { picks } = propsOf(pad.find(PlayersSheet)!) as unknown as Parameters<typeof PlayersSheet>[0];
    const { select: swap } = pad.pad().spec!.extraActions.find(({ id }) => id === "swapStrike") as { select: { slotId: string; personId: string } };
    expect(swap.personId, "the pick is the other batter").not.toBe(striker);
    (propsOf(picks as ReactElement).onSelect as PhonePadProps["onSelect"])(swap.slotId, swap.personId);
    expect(onStrike(), "the pick arrived").toBe(swap.personId);
    expect(top(pad), "a pick changes no figure").toBe(before);
  });

  it("in a super over it has that over's figures, and no stand between a wicket and the next ball", async () => {
    const six = (seq: number) => env(seq, "cricket.innings.summary", { runs: 6, wickets: 0, legalBalls: 6 });
    const ball = { over: 0, striker: A(1), nonStriker: A(2), bowler: H(11) };
    const out = { kind: "bowled", out: A(1), bowlerCredited: true };
    const pad = mountCricket([START, six(2), six(3), env(4, "cricket.superover.ball", { ...ball, ballInOver: 1, runs: { bat: 4 } }), env(5, "cricket.superover.ball", { ...ball, ballInOver: 2, runs: { bat: 0 }, wicket: out })], tiedWithSuperOver());
    await settle();
    pad.question()!.tap("data-candidate-id", A(3));
    pad.question()?.tap("data-role", "phone-question-confirm");
    press(boardButtons(pad)[0]);
    expect(top(pad)).toBe("Last wicket|Away 1|4/1|Extras|0");
    expect(top(pad)).toBe(onTheBoard(pad));
  });

  it("swap strike from More puts the other batter on strike for the next ball, and records nothing by itself", async () => {
    const pad = mountCricket();
    await settle();
    pad.question()!.tap("data-role", "phone-question-confirm");
    pad.question()!.tap("data-candidate-id", A(11));
    pad.key("run0");
    await settle();
    pad.key("more");
    press(by(pad.tree(), "data-more", "swapStrike"));
    expect(pad.find(PhoneSheet)).toBeUndefined();
    expect(pad.sent).toHaveLength(1);
    pad.key("run0");
    await settle();
    expect(pad.sent[1]!.payload).toMatchObject({ striker: H(2), nonStriker: H(1) });
  });
});

describe("an entry the pad's own fold refuses, while the server has not answered yet", () => {
  it("this over keeps every ball it showed, and the refused one is not among them", async () => {
    // The first ball of the innings and the refused one are the same to the score: a dot. Counting back from the newest ball would
    // take the one for the other. Seven balls, so that the over before has the first of them.
    const each = [0, 1, 2, 4, 0, 6, 3];
    const bowled = each.map((bat, i) => env(i + 2, "cricket.ball", { over: Math.floor(i / 6), ballInOver: (i % 6) + 1, striker: H(1), nonStriker: H(2), bowler: A(i < 6 ? 11 : 10), runs: { bat } }));
    for (const [count, strip] of [[3, "Over 1: · 1 2"], [7, "Over 2: 3"]] as const) {
      const pad = mountCricket([START, ...bowled.slice(0, count)], undefined, { silent: true });
      await settle();
      const said = () => {
        const { strip, big } = pad.pad().spec!.board as PhoneInningsBoard;
        return { strip: `${strip!.label}: ${strip!.chips.map(({ text }) => text).join(" ")}`, big };
      };
      const before = said();
      expect(before.strip, "premise").toBe(strip);
      // A free hit nobody is owed any more, as when the no-ball was taken back on another device: no fold takes it.
      const [over, ballInOver, bowler] = count === 3 ? [0, 4, A(11)] : [1, 2, A(10)];
      pad.pad().onAction({ event: { type: "cricket.ball", payload: { over, ballInOver, striker: H(1), nonStriker: H(2), bowler, runs: { bat: 0 }, freeHit: true } } });
      await settle();
      expect(pad.pad().refusal, "premise: the pad refused it, and says so").not.toBeNull();
      expect(pad.sent, "premise: the server has it, and has not answered").toHaveLength(1);
      expect(said()).toEqual(before);
    }
  });
});

describe("a decided match", () => {
  it("the result with both scores, no key but More, which still has the scorecard", async () => {
    const pad = mountCricket([START, TOTAL(2, 150), TOTAL(3, 90)]);
    await settle();
    const html = pad.html();
    expect(html).toMatch(/data-role="phone-result"[^>]*>Riverside won/);
    expect([...html.matchAll(/data-key="([^"]+)"/g)].map((key) => key[1])).toEqual(["undo", "more"]);
    pad.key("more");
    expect(propsOf(pad.find(PhoneSheet)!).title).toBe(en("pad.host.moreTitle"));
    expect(pad.pad().moreActions.map(({ type }) => type)).toContain("cricket.player.line");
  });
});

describe("the order of More", () => {
  it("what can be tapped first, then what cannot, each in the order it had; none is left out", async () => {
    const tile = (id: string, disabled = false): TileSpec => ({ id, label: "history.undo", labelText: id, kind: "standard", phases: ["live"], disabled, action: { sheet: id } }) as TileSpec;
    const pad = mountCricket();
    await settle();
    const own = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, { ...pad.pad(), openSheet: { kind: "action" }, guided: null, moreList: () => <p data-more="actions" />, tiles: [tile("one", true), tile("two"), tile("three", true), tile("four")] });
    undo.push(() => own.unmount());
    expect(own.tree().map((e) => propsOf(e)["data-more"]).filter(Boolean)).toEqual(["two", "four", "actions", "one", "three"]);
  });
});
