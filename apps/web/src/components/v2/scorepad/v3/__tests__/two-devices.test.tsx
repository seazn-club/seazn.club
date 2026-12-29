// Two devices score one match, and this one's entry loses its number because the other writes first. The REAL host of every sport in the registry, over
// the real queue and transport, and a ledger that takes an entry only at its own number and only if the engine does (`_ledger.ts`). Two things are asked:
// - an entry that loses twice in one pass goes by itself, once, with nobody touching the pad (2026-12-28: it stayed on the phone as "1 waiting" until the
//   next tap), and also when the scorer has left the pad. The pauses, and what ends them, are in use-pad-pipeline.test.tsx;
// - what the other device wrote is on this pad (2026-12-28: it was missing until a reload).
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../module-client";
import { EntriesStillHere } from "../../entries-still-here";
import { indexedDbQueueStore, type QueueStore } from "../../queue-store";
import { lineupPairFrom, ScorePad } from "../../registry";
import { deviceLinkTransport, sessionTransport } from "../../transport";
import { PadHostV3, type PadHostV3Props } from "../pad-host";
import { envelopeOf, ledger } from "../phone/__tests__/_ledger";
import { PhonePad, type PhonePadProps } from "../phone/phone-pad";
import { ActivityPanel } from "../activity";
import { DetailDock, type DetailDockProps } from "../detail-dock";
import { HOLD_MS } from "../../queue";
import { POLL_MS } from "../../use-fixture-stream";
import { resolvePad } from "../registry";
import { TileGrid } from "../tile-grid";
import type { TileSpec } from "../types";

const screen = vi.hoisted(() => ({ mode: "wide" as "phone" | "wide" }));
vi.mock("../phone/use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
// The real fold, answered with the same object for the same events (pad-host-open-sheet.test.tsx says why).
vi.mock("../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../module-client")>();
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

const mounted: (() => void)[] = [];
afterEach(async () => {
  if (mounted.length === 0) return;
  for (const leave of mounted.splice(0)) leave();
  await vi.advanceTimersByTimeAsync(5_000); // what is still being answered
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const side = (id: string, p: string): SideInfo => {
  const members = Array.from({ length: 11 }, (_, i) => ({ person_id: `${id}-${i + 1}`, full_name: `${p} ${i + 1}` }));
  return { id, name: p, members, lineup: members.map((m, i) => ({ ...m, slot: "starting", order_no: i + 1, roles: [], position_key: null })) } as unknown as SideInfo;
};
const SIDES = [side("H", "Riverside"), side("A", "Summit")] as const;
const en = (key: string, params?: Record<string, string | number>) => tRuntime(messages, key as MessageKey, params);
const DOORS = {
  "a device link": { identity: { recordedBy: null, deviceLinkId: "dl-1" }, auth: { kind: "device_link", token: "dl_secret" }, over: (fetchFn: typeof fetch) => deviceLinkTransport("dl_secret", { fetchFn }) },
  "a session": { identity: { recordedBy: "user-1", deviceLinkId: null }, auth: { kind: "session" }, over: (fetchFn: typeof fetch) => sessionTransport({ fetchFn }) },
} as const;
type Door = keyof typeof DOORS;

let n = 0;
type Entry = readonly [type: string, payload: Record<string, unknown>];
/** `pads`: how many devices have the match open, each a real pad. */
function mount(sport: string, layout: "wide" | "phone", door: Door, { opened = [], pads = 1 }: { opened?: readonly Entry[]; pads?: number } = {}) {
  screen.mode = layout;
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { event: undefined }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { activeElement: null, visibilityState: "visible", querySelectorAll: () => [] }));
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: false, error: { code: "FORBIDDEN", message: "plan" } }), { status: 403 })); // no channel: it polls
  const found = builtinModules.find((m) => m.key === sport)!;
  const engine = resolveModuleClient(sport, found.version);
  const cfg = engine.configSchema.parse(sport === "generic" ? { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: true } : Object.values(found.variants)[0]);
  const lineups = lineupPairFrom(...SIDES);
  const server = ledger(engine, cfg, lineups, [["core.start"], ...opened]);
  const { identity, auth, over } = DOORS[door];
  const device = () => {
    // `ended`: the link, or the scorer's session.
    const net = { offline: false, ended: false, asked: [] as string[] };
    const refused: string[] = [];
    // A match has one queue in a browser. Two devices do not share it, so here each has a match id of its own.
    const fixtureId = `fx-${++n}`;
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (net.offline) throw new TypeError("offline");
      if (init?.method !== "POST") net.asked.push(String(input).split("/").at(-1)!);
      if (net.ended) return (refused.push(init?.method ?? "GET"), new Response(JSON.stringify({ ok: false, error: { code: door === "a session" ? "UNAUTHENTICATED" : "LINK_REVOKED", message: "raw" } }), { status: 401 }));
      return server.fetchFn(input, init);
    }) as typeof fetch;
    // What the pad tells the page around it is what it shows: its list of entries, and the score of its board.
    const shown = { events: server.rows.map(envelopeOf) as readonly EventEnvelope[], state: null as unknown, reports: 0 };
    // The scoring page's own pad (`ScorePad`), and in it the host with what it is given there, the queue's name too. Only the way to the server is this file's.
    const [home, away] = SIDES;
    const given = renderIsland(ScorePad, {
      sportKey: sport, moduleVersion: found.version, resolvedConfig: cfg, stageKind: null, rulesVersion: undefined, canOrganise: door === "a session", fixtureId, home, away,
      identity, auth, entitlements: {}, initialEvents: server.rows.map(envelopeOf) as EventEnvelope[], phone: { open: true, onBack: () => {} },
      onEvents: (events) => ((shown.events = events), (shown.reports += 1)), onStateChange: (state) => (shown.state = state),
    }).tree().find((e) => e.type === PadHostV3)!;
    const props: PadHostV3Props = { ...(given.props as PadHostV3Props), transport: over(fetchFn) };
    const host = renderIsland<PadHostV3Props>(PadHostV3, props);
    mounted.push(() => host.unmount());
    /** The match opened here once more: a new pad, over what the server has by then. */
    const again = () => void mounted.push(renderIsland<PadHostV3Props>(PadHostV3, { ...props, initialEvents: server.rows.map(envelopeOf) as EventEnvelope[] }).unmount);
    const pad = () => propsOf((host.tree().find((e) => e.type === (layout === "wide" ? TileGrid : PhonePad)))!) as unknown as { tiles: readonly TileSpec[]; onAction: (action: TileSpec["action"]) => void };
    // The activity list is the pad's own on a phone, and a panel beside the board elsewhere.
    const list = () => propsOf(host.tree().find((e) => e.type === (layout === "wide" ? ActivityPanel : PhonePad))!) as unknown as { onAmend: (eventId: string) => Promise<string | null>; onUndo: (() => void) | null; onVoid: (eventId: string) => void };
    const amend = (eventId: string) => list().onAmend(eventId);
    /** *Undo*: the phone's button takes the last entry, the list beside the board the row that is pressed. */
    const undo = (row: string) => (layout === "phone" ? list().onUndo!() : list().onVoid(row));
    /** A tap in the panel or the question that is open: on this player, or on the first thing there. What it makes of `payload`. */
    const answer = async (payload: Record<string, unknown>, person?: string) => {
      const picks = (makes: (payload: Record<string, unknown>) => Record<string, unknown>) => person === undefined || Object.values(makes(payload)).includes(person);
      const { followUp, detail } = (layout === "phone" ? pad() : { followUp: null, detail: host.tree().find((e) => e.type === DetailDock) }) as unknown as Pick<PhonePadProps, "followUp"> & { detail: ReactElement };
      if (followUp !== null) {
        const row = followUp.spec.groups.flatMap(({ rows }) => rows).find((one) => picks(one.answer))!;
        followUp.onAnswer(row.answer);
        return row.answer(payload);
      }
      const { spec, store, heldId } = propsOf(detail) as unknown as DetailDockProps;
      const { mutate } = spec!.chips.find((chip) => picks(chip.mutate))!;
      await store.mutateHeld(heldId, mutate);
      return mutate(payload);
    };
    const said = (): string | null => {
      if (layout === "phone") return (pad() as unknown as { refusal: { text: string } | null }).refusal?.text ?? null;
      const line = host.tree().find((e) => (propsOf(e) as Record<string, unknown>)["data-role"] === "v3-rejection");
      return line === undefined ? null : String((propsOf(line) as { children: unknown }).children);
    };
    const dismiss = () =>
      layout === "phone"
        ? (pad() as unknown as { refusal: { onDismiss: () => void } }).refusal.onDismiss()
        : (propsOf(host.tree().find((e) => (propsOf(e) as Record<string, unknown>)["data-testid"] === "pad-rejection-dismiss")!) as unknown as { onClick: () => void }).onClick();
    return { fixtureId, again, net, refused, shown, pad, amend, answer, undo, said, dismiss, waiting: async () => (await indexedDbQueueStore(props.queueDbName!).list()).length, leave: () => host.unmount(), tap: ([type, payload]: Entry) => pad().onAction({ event: { type, payload } }) };
  };
  const devices = Array.from({ length: pads }, device);
  /** The score of these entries, by the engine. */
  const scoreOf = (events: readonly EventEnvelope[]) => foldMatch(engine, cfg, lineups, [...events]);
  return { server, devices, scoreOf, ...devices[0]! };
}

/** One entry of each sport as the scorer makes it, in its first minute: a whole one, so that no question stands before it. */
const ENTRIES: Record<string, { type: string; payload: Record<string, unknown> }> = {
  football: { type: "football.goal", payload: { by: "H" } },
  cricket: { type: "cricket.ball", payload: { over: 0, ballInOver: 1, striker: "H-1", nonStriker: "H-2", bowler: "A-11", runs: { bat: 1 } } },
  boardgame: { type: "boardgame.result", payload: { winner: "H", method: "checkmate" } },
  carrom: { type: "carrom.board.summary", payload: { winner: "H", opponentCoinsLeft: 4 } },
  generic: { type: "generic.score", payload: { by: "H", points: 1 } },
  volleyball: { type: "volleyball.rally", payload: { wonBy: "H", serving: "H" } },
  badminton: { type: "badminton.rally", payload: { wonBy: "H" } },
  tabletennis: { type: "tabletennis.rally", payload: { wonBy: "H", serving: "H" } },
  tennis: { type: "tennis.point", payload: { by: "H" } },
  icehockey: { type: "icehockey.goal", payload: { by: "H" } },
  hockey: { type: "hockey.goal", payload: { by: "H", kind: "fg" } },
};
/** One by the other device in front of it, where the engine takes both. In the others one entry is the match, or the next ball is numbered. */
const OTHERS: Record<string, Entry> = {
  football: ["football.goal", { by: "A" }],
  generic: ["generic.score", { by: "A", points: 1 }],
  volleyball: ["volleyball.rally", { wonBy: "A", serving: "H" }],
  badminton: ["badminton.rally", { wonBy: "A" }],
  tabletennis: ["tabletennis.rally", { wonBy: "A", serving: "H" }],
  tennis: ["tennis.point", { by: "A" }],
  icehockey: ["icehockey.goal", { by: "A" }],
  hockey: ["hockey.goal", { by: "A", kind: "fg" }],
  carrom: ["carrom.board.summary", { winner: "A", opponentCoinsLeft: 4 }],
};
const PHONES = builtinModules.map(({ key }) => key).filter((key) => resolvePad(key, en).phoneBoard !== undefined);
const CASES = (["wide", "phone"] as const).flatMap((layout) => (layout === "wide" ? builtinModules.map(({ key }) => key) : PHONES).flatMap((sport) => (Object.keys(DOORS) as Door[]).map((door) => ({ sport, layout, door }))));

describe("an entry outrun twice in one pass goes by itself", () => {
  it("covers every sport of the registry, and the phone boards there are", () => {
    expect([Object.keys(ENTRIES).sort(), PHONES.length > 2]).toEqual([builtinModules.map(({ key }) => key).sort(), true]);
  });

  it.each(CASES)("$sport, $layout, over $door", async ({ sport, layout, door }) => {
    const { server, pad } = mount(sport, layout, door);
    await vi.advanceTimersByTimeAsync(0);
    let outrun = 0;
    server.refusing = () => {
      if (outrun < 2) server.theirs("core.note", { text: `theirs ${++outrun}` });
      return false;
    };
    const { type, payload } = ENTRIES[sport]!;
    pad().onAction({ event: { type, payload } });
    // Until it is sent, longer than any hold; then ten minutes with nobody at the pad.
    for (let waited = 0; server.posts.length === 0 && waited < 60_000; waited += 100) await vi.advanceTimersByTimeAsync(100);
    expect([outrun, server.posts.length], "rig: it was sent, and outrun twice").toEqual([2, 2]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(server.rows.filter((row) => row.type === type).map((row) => row.idempotency_key), "recorded, and once").toEqual([server.posts[0]!.idempotency_key]);
    expect(server.posts.length, "by one request more").toBe(3);
  });

  /** Sent, outrun twice, and waiting: then the scorer goes to another page of the app, or the page takes the pad away. */
  const waits = async (sport: string, layout: "wide" | "phone", door: Door) => {
    const match = mount(sport, layout, door);
    await vi.advanceTimersByTimeAsync(0);
    let outrun = 0;
    match.server.refusing = () => (outrun++ < 2 && match.server.theirs("core.note", { text: "theirs" }), false);
    match.tap([ENTRIES[sport]!.type, ENTRIES[sport]!.payload]);
    for (let waited = 0; match.server.posts.length < 2 && waited < 60_000; waited += 50) await vi.advanceTimersByTimeAsync(50);
    expect([match.server.posts.length, await match.waiting()], "rig: it waits").toEqual([2, 1]);
    return match;
  };

  it.each(CASES)("$sport, $layout, over $door: also when the scorer leaves the pad", async ({ sport, layout, door }) => {
    const { server, leave, waiting } = await waits(sport, layout, door);
    leave();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(server.rows.filter((row) => row.type === ENTRIES[sport]!.type).map((row) => row.idempotency_key)).toEqual([server.posts[0]!.idempotency_key]);
    expect([server.posts.length, await waiting()]).toEqual([3, 0]);
  });

  /** What the screen of the ended link says of this match's entries, ten times a second for five seconds from the moment it is there. */
  const endedScreen = async (fixtureId: string) => {
    const line = renderIsland(EntriesStillHere, { fixtureId, one: "one waits", other: "{count} wait" });
    mounted.push(() => line.unmount());
    const said: string[] = [];
    for (let i = 0; i <= 50; i++) {
      said.push(textOf(line.tree()[0]) ?? "");
      await vi.advanceTimersByTimeAsync(100);
    }
    return said;
  };

  it.each(CASES)("$sport, $layout, over $door: not with a link or a session that has ended, and it is kept", async ({ sport, layout, door }) => {
    const { server, net, refused, leave, waiting } = await waits(sport, layout, door);
    net.ended = true;
    leave();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect([refused, server.posts.length, await waiting()], "one question to the server").toEqual([["GET"], 2, 1]);
  });

  it.each(CASES)("$sport, $layout, over $door: the link or the session ends while the pad stays open, and it is kept", async ({ sport, layout, door }) => {
    const { fixtureId, server, net, refused, shown, waiting, leave } = await waits(sport, layout, door);
    net.ended = true;
    const { reports } = shown;
    const posts = () => refused.filter((method) => method === "POST").length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect([posts(), await waiting()], "tried once, and kept").toEqual([1, 1]);
    expect(shown.reports, "the page around the pad is told, which reads and shows that it has ended").toBeGreaterThan(reports);
    for (const [target, type] of [[window, "focus"], [window, "online"], [document, "visibilitychange"]] as const) target.dispatchEvent(new Event(type));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    leave();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect([posts(), server.posts.length, await waiting()], "and never again by itself").toEqual([1, 2, 1]);
    expect((await endedScreen(fixtureId)).at(-1), "and the screen that takes the pad's place says so").toBe("one waits");
  });

  // Seen in the browser on 2026-12-29: the goal's first send met a link that had been replaced. It was gone from the phone, and nothing said so.
  it.each(CASES.flatMap((row) => (["it is sent", "the page takes the pad away"] as const).map((then) => ({ ...row, then }))))(
    "$sport, $layout, over $door: an entry made after the end, and $then: kept, said, and recorded once by the pad that may",
    async ({ sport, layout, door, then }) => {
      const { fixtureId, server, net, refused, tap, leave, waiting, again } = mount(sport, layout, door);
      await vi.advanceTimersByTimeAsync(0);
      net.ended = true;
      tap([ENTRIES[sport]!.type, ENTRIES[sport]!.payload]);
      const posts = () => refused.filter((method) => method === "POST").length;
      for (let waited = 0; then === "it is sent" && posts() === 0 && waited < 60_000; waited += 50) await vi.advanceTimersByTimeAsync(50);
      leave();
      expect((await endedScreen(fixtureId)).at(-1), "the screen that takes the pad's place says so").toBe("one waits");
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect([posts(), await waiting(), server.posts.length], "asked once").toEqual([1, 1, 0]);
      net.ended = false;
      again();
      await vi.advanceTimersByTimeAsync(60_000);
      expect([server.rows.filter((row) => row.type === ENTRIES[sport]!.type).length, await waiting()], "recorded once").toEqual([1, 0]);
    },
  );
});

// Review I3, 2026-12-29: a refusal nobody had dismissed, and then a sign-out. The pad called the refused entry saved, and told him not to enter it again. Over a
// session only: when a link ends, another screen takes the pad's place. The words are typed here, not read from the dictionary.
describe("an entry that is lost, and one that is kept because the session has ended", () => {
  const SESSIONS = CASES.filter(({ door }) => door === "a session");
  const KEPT = "Not recorded — your session has ended. What you entered is saved on this device and is sent when you sign in and open this match here again. Do not enter it again.";
  const LOST = "Not recorded — that action isn't valid here.";
  /** The lost entry by its name, its own reason, and nothing behind that. */
  const EARLIER = /^An earlier entry was not recorded \(.+\)\. That action isn't valid here\.$/;
  const signedIn = async (sport: string, layout: "wide" | "phone") => {
    const match = mount(sport, layout, "a session");
    await vi.advanceTimersByTimeAsync(0);
    const asked = () => match.server.posts.length + match.refused.filter((method) => method === "POST").length;
    /** A tap, its answer, and what the pad says then. */
    const answered = async (tap: () => void) => {
      const before = asked();
      tap();
      for (let waited = 0; asked() === before && waited < 60_000; waited += 50) await vi.advanceTimersByTimeAsync(50);
      expect(asked(), "rig: it was sent").toBeGreaterThan(before);
      await vi.advanceTimersByTimeAsync(1_000);
      return match.said();
    };
    return { ...match, enter: () => answered(() => match.tap([ENTRIES[sport]!.type, ENTRIES[sport]!.payload])), takeBack: () => answered(() => match.undo(match.shown.events.at(-1)!.id)) };
  };
  /** Two sentences: the lost entry's, and the kept one's behind it. */
  const expectBoth = (said: string | null) => {
    expect(said?.endsWith(` ${KEPT}`), said ?? "nothing said").toBe(true);
    expect(said!.slice(0, -KEPT.length - 1)).toMatch(EARLIER);
  };

  /** Board games: the first entry is the match, so there is no second beside one that is kept. */
  const SECOND = SESSIONS.filter(({ sport }) => sport !== "boardgame");

  it("covers every sport of the registry", () => {
    expect([SESSIONS, SECOND].map((rows) => new Set(rows.map(({ sport }) => sport)).size)).toEqual([builtinModules.length, builtinModules.length - 1]);
  });

  it.each(SESSIONS)("$sport, $layout: refused, then the session ends: both are said, and after he has signed in only the lost one, until he closes it", async ({ sport, layout }) => {
    const { server, net, enter, takeBack, said, dismiss, waiting } = await signedIn(sport, layout);
    server.refusing = true;
    expect(await enter()).toBe(LOST);
    server.refusing = false;
    net.ended = true;
    const both = await enter();
    expectBoth(both);
    expect([await takeBack(), await waiting()], "said once, however often he taps").toEqual([both, 2]);
    net.ended = false;
    const left = await enter();
    expect(left).toMatch(EARLIER);
    expect([await waiting(), server.rows.map(({ type }) => type)], "all sent, once, in order").toEqual([0, ["core.start", ENTRIES[sport]!.type, "core.void", ENTRIES[sport]!.type]]);
    expect(await takeBack(), "a refusal does not go with a tap").toBe(left);
    dismiss();
    expect(said()).toBeNull();
  });

  it.each(SECOND.flatMap((row) => [false, true].map((endsAgain) => ({ ...row, endsAgain }))))(
    "$sport, $layout: the session ends, he signs in, and the kept entry is refused: no more is it called saved (it ends again: $endsAgain)",
    async ({ sport, layout, endsAgain }) => {
      const { server, net, enter, waiting } = await signedIn(sport, layout);
      net.ended = true;
      expect(await enter()).toBe(KEPT);
      net.ended = false;
      let judged = 0;
      server.refusing = () => judged++ === 0 && ((net.ended = endsAgain), true);
      const said = await enter();
      if (endsAgain) expectBoth(said);
      else expect(said).toMatch(EARLIER);
      expect(await waiting()).toBe(endsAgain ? 1 : 0);
    },
  );

  it.each(SESSIONS.flatMap((row) => (["before", "after"] as const).map((closed) => ({ ...row, closed }))))(
    "$sport, $layout: he closes the refusal $closed the session ends: the next tap says only that its entry is kept",
    async ({ sport, layout, closed }) => {
      const { server, net, enter, takeBack, said, dismiss } = await signedIn(sport, layout);
      server.refusing = true;
      expect(await enter()).toBe(LOST);
      server.refusing = false;
      if (closed === "before") dismiss();
      net.ended = true;
      if (closed === "after") {
        expectBoth(await enter());
        dismiss();
      }
      expect(said()).toBeNull();
      expect(await (closed === "before" ? enter() : takeBack())).toBe(KEPT);
    },
  );
});

describe("what the other device recorded is on this pad after a lost race", () => {
  /** What the other device writes in front of one try of ours: a real entry of the sport where the engine takes ours behind it, and a remark elsewhere. */
  const THEIRS: Record<string, Entry> = Object.fromEntries(builtinModules.map(({ key }) => [key, key in OTHERS ? OTHERS[key]! : (["core.note", { text: "theirs" }] as const)]));
  const ours = (sport: string): Entry => [ENTRIES[sport]!.type, ENTRIES[sport]!.payload];
  const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);
  /** Until it is sent, longer than any hold, and then until every try of it is over. Shorter than one tick of the stream. */
  const sent = async ({ server }: ReturnType<typeof mount>, tries = 1) => {
    for (let waited = 0; server.posts.length === 0 && waited < 60_000; waited += 100) await vi.advanceTimersByTimeAsync(100);
    for (let waited = 0; server.posts.length < tries && waited < 10_000; waited += 100) await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(300);
    expect(server.posts.length, "rig").toBe(tries);
  };
  /** In front of each try of ours, the next of these. */
  const inFront = ({ server }: ReturnType<typeof mount>, writes: readonly (() => void)[]) => {
    let lost = 0;
    server.refusing = () => (writes[lost++]?.(), false);
  };
  const right = ({ server, devices, scoreOf }: ReturnType<typeof mount>) => {
    for (const { shown } of devices) {
      expect(ids(shown.events), "every row of the ledger, once, in its order").toEqual(ids(server.rows));
      expect(shown.state, "and the score of them").toEqual(scoreOf(server.rows.map(envelopeOf)));
    }
  };

  it("in most sports what they write is an entry that scores", () => {
    expect(Object.keys(OTHERS).filter((key) => key in ENTRIES).length).toBeGreaterThanOrEqual(8);
  });

  const LOSES = CASES.flatMap((row) => [1, 2, 3].map((lost) => ({ ...row, lost })));
  it.each(LOSES)("$sport, $layout, over $door, $lost lost: list and score at once, and nothing is asked twice in a quiet minute", async ({ sport, layout, door, lost }) => {
    const match = mount(sport, layout, door);
    await vi.advanceTimersByTimeAsync(0);
    inFront(match, Array.from({ length: lost }, () => () => match.server.theirs(...THEIRS[sport]!)));
    match.tap(ours(sport));
    // One lost: 409, again. Two: 409, 409, a pause, again. Three: 409, 409, a pause, 409, again.
    await sent(match, lost + 1);
    right(match);
    expect(match.server.rows.length, "rig").toBe(1 + lost + 1);

    await vi.advanceTimersByTimeAsync(20_000); // whatever is still on its way
    match.net.asked.length = 0;
    const { reports } = match.shown;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([match.net.asked, match.shown.reports - reports]).toEqual([Array.from({ length: 4 }, () => `events?since_seq=${match.server.rows.length}`), 0]);
    right(match);
  });

  const GOES_ON = CASES.filter(({ sport }) => sport in OTHERS);
  it.each(GOES_ON)("$sport, $layout, over $door: the connection goes after the lost race, and the next entry waits on the right score", async ({ sport, layout, door }) => {
    const match = mount(sport, layout, door);
    await vi.advanceTimersByTimeAsync(0);
    inFront(match, [() => match.server.theirs(...THEIRS[sport]!)]);
    match.tap(ours(sport));
    await sent(match, 2);
    match.net.offline = true;
    match.tap(ours(sport));
    await vi.advanceTimersByTimeAsync(40_000);
    const waiting = match.shown.events.at(-1)!;
    expect([ids(match.shown.events), waiting.type]).toEqual([[...ids(match.server.rows), waiting.id], ours(sport)[0]]);
    expect(match.shown.state).toEqual(match.scoreOf([...match.server.rows.map(envelopeOf), waiting]));

    match.server.theirs("core.note", { text: "while it was gone" });
    match.net.offline = false;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(match.server.rows.at(-1)!.type).toBe(ours(sport)[0]);
    right(match);
  });

  /** An entry this pad has seen, taken back or corrected in front of ours. */
  const CHANGES = { "takes back": 1, corrects: 2 } as const;
  const CHANGED = GOES_ON.flatMap((row) => (Object.keys(CHANGES) as (keyof typeof CHANGES)[]).map((change) => ({ ...row, change })));
  it.each(CHANGED)("$sport, $layout, over $door: the other device $change an entry in front of ours", async ({ sport, layout, door, change }) => {
    const match = mount(sport, layout, door, { opened: [THEIRS[sport]!] });
    const { server } = match;
    await vi.advanceTimersByTimeAsync(0);
    const before = match.scoreOf(server.rows.map(envelopeOf));
    inFront(match, [() => {
      server.takeBack(server.rows[1]!.id);
      if (change === "corrects") server.theirs("core.note", { text: "in its place" });
    }]);
    match.tap(ours(sport));
    await sent(match, 2);
    expect([server.rows.length, server.rows[2]!.voids_event_id], "rig").toEqual([3 + CHANGES[change], server.rows[1]!.id]);
    expect(match.shown.state, "rig: it counted").not.toEqual(before);
    right(match);
  });

  // The sports whose entries can follow each other without end, over both layouts there are.
  const ENDLESS = ["generic", "football", "badminton"].flatMap((sport) => (["wide", "phone"] as const).filter((layout) => layout === "wide" || PHONES.includes(sport)).map((layout) => ({ sport, layout })));
  it.each(ENDLESS.flatMap((row) => [2, 3].flatMap((pads) => [0, 100, 300].map((ms) => ({ ...row, pads, ms })))))("$sport, $layout: $pads pads on one match, $ms ms to the server: all show the same", async ({ sport, layout, pads, ms }) => {
    const match = mount(sport, layout, "a device link", { pads });
    const { server, devices } = match;
    server.answerMs = server.readMs = ms;
    await vi.advanceTimersByTimeAsync(1_000);
    let refused = 0;
    const { fetchFn } = server;
    server.fetchFn = (async (...request: Parameters<typeof fetch>) => {
      const answer = await fetchFn(...request);
      if (answer.status === 409) refused += 1;
      return answer;
    }) as typeof fetch;
    for (let round = 0; round < 3; round += 1) {
      for (const [i, { tap }] of devices.entries()) tap(i % 2 === 0 ? ours(sport) : THEIRS[sport]!);
      await vi.advanceTimersByTimeAsync(700 + round * 400); // not one press twice
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect([server.rows.length, refused > 0], "rig: all are recorded, and some lost their number").toEqual([1 + 3 * pads, true]);
    right(match);
    for (const { net } of devices) net.asked.length = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(devices.map(({ net }) => net.asked.length)).toEqual(devices.map(() => 4));
  });
});

// The scorer of a recorded goal is named, and the server refuses the name, because the other device has written a later time. The goal stands. A scorer who
// reads that it was "not recorded" enters it again (2026-12-28). Every sport that lets an entry be completed later, on both pads.
describe("a refused change to a recorded entry is not called a lost entry", () => {
  /** The entry of `ENTRIES` leaves nothing to add here. A win without how does. */
  const INCOMPLETE: typeof ENTRIES = { boardgame: { type: "boardgame.result", payload: { winner: "H" } } };
  const completed = new Set<string>();
  it.each(CASES)("$sport, $layout, over $door", async ({ sport, layout, door }) => {
    const { server, waiting, tap, amend, said } = mount(sport, layout, door);
    await vi.advanceTimersByTimeAsync(0);
    const { type, payload } = INCOMPLETE[sport] ?? ENTRIES[sport]!;
    tap([type, payload]);
    for (let waited = 0; server.posts.length === 0 && waited < 60_000; waited += 100) await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(60_000); // the hold and every question are over
    const recorded = server.rows.map((row) => [row.id, row.type]);
    const entry = server.rows.at(-1)!;
    expect([entry.type, said()], "rig: recorded").toEqual([type, null]);
    server.refusing = (post) => post.replaces_event_id !== undefined;
    await amend(entry.id);
    await vi.advanceTimersByTimeAsync(60_000);
    const change = server.posts.at(-1)!;
    if (change.replaces_event_id === undefined) return expect(said(), "nothing to complete").toBeNull();
    completed.add(`${sport}, ${layout}`);
    expect(said()).toMatch(/^A change to an entry was refused \([^)]+\)\. That action isn't valid here\.$/);
    expect([server.rows.map((row) => [row.id, row.type]), await waiting()], "the entry stands, and nothing waits").toEqual([recorded, 0]);
  });

  const takenBack = new Set<string>();
  it.each(CASES)("$sport, $layout, over $door: the entry itself is refused with a change to it on hold, and the scorer takes the change back: now it is said that the entry is lost", async ({ sport, layout, door }) => {
    const { server, net, shown, waiting, tap, amend, undo, said } = mount(sport, layout, door);
    await vi.advanceTimersByTimeAsync(0);
    const before = server.rows.length;
    net.offline = true;
    const { type, payload } = INCOMPLETE[sport] ?? ENTRIES[sport]!;
    tap([type, payload]);
    await vi.advanceTimersByTimeAsync(60_000); // the hold and every question are over
    expect([await waiting(), server.posts.length], "rig: it waits").toEqual([1, 0]);
    await amend(shown.events.at(-1)!.id);
    await vi.advanceTimersByTimeAsync(0);
    if ((await waiting()) === 1) return; // nothing to complete
    takenBack.add(`${sport}, ${layout}`);
    net.offline = false;
    server.refusing = () => true;
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(100);
    expect([server.posts.length, await waiting(), said()], "the entry is refused, and its change is to go in its place").toEqual([1, 1, null]);
    undo(shown.events.at(-1)!.id);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said()).toMatch(/^An earlier entry was not recorded \([^)]+\)\. That action isn't valid here\.$/);
    expect([server.posts.length, server.rows.length, await waiting()]).toEqual([1, before, 0]);
  });

  it("were asked of every sport but cricket, whose ball is complete when it is recorded", () => {
    const all = [...new Set(CASES.filter(({ sport }) => sport !== "cricket").map(({ sport, layout }) => `${sport}, ${layout}`))].sort();
    expect(all.length).toBeGreaterThan(10);
    expect([[...completed].sort(), [...takenBack].sort()]).toEqual([all, all]);
  });
});

// Review I3 of the tennis phone board, 2026-12-29: a change to an entry goes to the end of the match, and waits up to 10 s for its panel. A point of the other
// device came in between: the game went behind it, and the point was gone (1-0, 0-15 became 1-0, 0-0), and nobody was told. The change is left out then, and
// only then: a name given late is recorded behind a goal or a card of theirs, whichever of the two comes first in a list.
describe("a change to a recorded entry, and the other device's next entry comes before it is sent", () => {
  const times = (n: number, entry: Entry) => Array.from({ length: n }, () => entry);
  /** Ours, theirs, and who is named in ours. `opened`: what is there before. `out`: behind theirs it would be another match, so it is left out. */
  const LATE: Record<string, { ours: Entry; theirs: Entry; person?: string; opened?: readonly Entry[]; out?: true }> = {
    "tennis, the game": { ours: ["tennis.point", { by: "H" }], theirs: ["tennis.point", { by: "A" }], opened: times(3, ["tennis.point", { by: "H" }]), out: true },
    "carrom, a board": { ours: ["carrom.board.summary", { winner: "H", opponentCoinsLeft: 4 }], theirs: OTHERS.carrom!, out: true },
    "badminton, the game": { ours: ["badminton.rally", { wonBy: "H" }], theirs: ["badminton.rally", { wonBy: "A" }], opened: times(20, ["badminton.rally", { wonBy: "H" }]), out: true },
    "badminton, a rally": { ours: ["badminton.rally", { wonBy: "H" }], theirs: ["badminton.rally", { wonBy: "A" }] },
    "tabletennis, the game": { ours: ["tabletennis.rally", { wonBy: "H" }], theirs: ["tabletennis.rally", { wonBy: "A" }], opened: times(10, ["tabletennis.rally", { wonBy: "H" }]), out: true },
    "volleyball, the set": { ours: ["volleyball.rally", { wonBy: "H", serving: "H" }], theirs: ["volleyball.rally", { wonBy: "A", serving: "A" }], opened: times(24, ["volleyball.rally", { wonBy: "H", serving: "H" }]), out: true },
    "football, a goal before the half ends": { ours: ["football.goal", { by: "H" }], theirs: ["football.period", { phase: "HT" }], person: "H-9", out: true },
    "tabletennis, a rally": { ours: ["tabletennis.rally", { wonBy: "H", serving: "H" }], theirs: OTHERS.tabletennis! },
    "volleyball, a rally": { ours: ["volleyball.rally", { wonBy: "H", serving: "H" }], theirs: OTHERS.volleyball! },
    "generic, a point": { ours: ["generic.score", { by: "H", points: 1 }], theirs: OTHERS.generic! },
    "football, a goal": { ours: ["football.goal", { by: "H" }], theirs: ["football.goal", { by: "A", scorer: "A-9" }], person: "H-9" },
    "football, a card": { ours: ["football.card", { by: "H", color: "yellow" }], theirs: ["football.card", { by: "A", color: "yellow", person: "A-9" }], person: "H-9" },
    "hockey, a goal": { ours: ["hockey.goal", { by: "H", kind: "fg" }], theirs: ["hockey.goal", { by: "A", kind: "fg", person: "A-9" }], person: "H-9" },
    "hockey, a card": { ours: ["hockey.suspension.start", { by: "H", class: "green" }], theirs: ["hockey.suspension.start", { by: "A", class: "green", person: "A-9" }], person: "H-9" },
    "icehockey, a goal": { ours: ["icehockey.goal", { by: "H" }], theirs: ["icehockey.goal", { by: "A", person: "A-9" }], person: "H-9" },
    "icehockey, a penalty": { ours: ["icehockey.suspension.start", { by: "H", class: "minor" }], theirs: ["icehockey.suspension.start", { by: "A", class: "minor", person: "A-9" }], person: "H-9" },
  };
  const COMES = ["while it is on hold", "as it is sent", "as it is sent again, behind a remark"] as const;
  const ROWS = Object.keys(LATE).flatMap((entry) => {
    const layouts = (["wide", "phone"] as const).filter((layout) => layout === "wide" || PHONES.includes(entry.split(",")[0]!));
    return layouts.flatMap((layout) => COMES.flatMap((comes) => (["with an answer", "without one"] as const).map((given) => ({ entry, layout, comes, given }))));
  });
  const REFUSED = /^A change to an entry was refused \([^)]+\)\. That action couldn't be recorded\.$/;

  it("covers every sport where a second entry fits behind the first", () => {
    expect([...new Set(Object.keys(LATE).map((entry) => entry.split(",")[0]!))].sort()).toEqual(Object.keys(OTHERS).sort());
  });

  it.each(ROWS)("$entry, $layout, $comes, $given", async ({ entry, layout, comes, given }) => {
    const { ours, theirs, person, opened = [], out = false } = LATE[entry]!;
    const sport = entry.split(",")[0]!;
    const { server, net, shown, waiting, tap, amend, answer, said, scoreOf } = mount(sport, layout, "a device link", { opened });
    await vi.advanceTimersByTimeAsync(0);
    tap(ours);
    await vi.advanceTimersByTimeAsync(60_000); // the hold and every question are over
    const recorded = server.rows.at(-1)!;
    expect([recorded.type, recorded.payload, said(), await waiting()], "rig: recorded").toEqual([...ours, null, 0]);
    const their = () => void server.theirs(...theirs);
    const remark = () => void server.theirs("core.note", { text: "theirs" });

    // The pad reads every 15 s. The change is made so that the next read falls into the middle of its hold, or right after a read, so that none does.
    net.asked.length = 0;
    for (let waited = 0; net.asked.length === 0 && waited < 2 * POLL_MS; waited += 50) await vi.advanceTimersByTimeAsync(50);
    if (comes === "while it is on hold") await vi.advanceTimersByTimeAsync(POLL_MS - HOLD_MS / 2);
    await amend(recorded.id);
    if (comes === "while it is on hold") their();
    const inFront = comes === "as it is sent" ? [their] : comes === "while it is on hold" ? [] : [remark, their];
    server.refusing = (post) => (post.replaces_event_id !== undefined && inFront.shift()?.(), false);
    await vi.advanceTimersByTimeAsync(400);
    const changed = given === "with an answer" ? await answer(ours[1], person) : ours[1];
    if (given === "with an answer") expect(changed, "rig").not.toEqual(ours[1]);
    if (person !== undefined && given === "with an answer") expect(Object.values(changed)).toContain(person);
    const told = out && given === "with an answer" ? expect.stringMatching(REFUSED) : null;
    if (comes === "while it is on hold" && layout === "wide") {
      await vi.advanceTimersByTimeAsync((HOLD_MS * 3) / 4 - 400);
      expect([said(), await waiting()], "left out at once, or on hold as long as ever").toEqual([told, out ? 0 : 2]);
    }
    await vi.advanceTimersByTimeAsync(60_000);

    const [mine, second] = ([["dl-1", ours], ["dl-2", theirs]] as const).map(([by, [type]]) => server.rows.filter((row) => row.device_link_id === by && row.type === type && row.seq >= recorded.seq && !server.rows.some((one) => one.voids_event_id === row.id)));
    expect([mine!.map(({ payload }) => payload), second!.map(({ payload }) => payload)], "each once").toEqual([[out ? ours[1] : changed], [theirs[1]]]);
    expect(mine![0]!.id === recorded.id, "the entry as it was").toBe(out);
    if (out) {
      const both = scoreOf([...server.rows.slice(0, recorded.seq), second![0]!].map(envelopeOf));
      if (sport === "tennis") expect(both, "1-0, 0-15").toMatchObject({ games: { home: 1, away: 0 }, points: { home: 0, away: 1 } });
      expect(scoreOf(server.rows.map(envelopeOf)), "their point is there").toEqual(both);
    }
    expect(shown.state, "and this pad shows it").toEqual(scoreOf(server.rows.map(envelopeOf)));
    expect([said(), await waiting()]).toEqual([told, 0]);
  });
});
