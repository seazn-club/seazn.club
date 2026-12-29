// An entry is changed, and the change is changed, before the server has answered for the first one. Whatever it then refuses, one entry stands: as the last
// change that it took says, or as it was. Until 2026-12-29 a second change went out as a NEW entry when the first was refused, beside the recorded one: a goal
// stood twice, and no scorer had done anything wrong. The real hook over its real queue, and a ledger that folds each entry with the sport's own engine.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foldMatch, initSquads, type LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { messages, type MessageKey } from "@/lib/messages";
import { resolveModuleClient } from "../module-client";
import { HOLD_MS } from "../queue";
import { memoryQueueStore, type QueueStore } from "../queue-store";
import { deviceLinkTransport } from "../transport";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";
import { decidedShootout, shootoutCfgOf } from "../v3/__tests__/_period-fold";
import { envelopeOf, ledger, type Payload, type Spec } from "../v3/phone/__tests__/_ledger";
import { resolvePad } from "../v3/registry";
import type { PadHostView } from "../v3/types";

// The queue of a phone, which outlives the page.
const stores = vi.hoisted(() => new Map<string, QueueStore>());
vi.mock("../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../queue-store")>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stores.clear();
  vi.useRealTimers();
});

const en = (key: string, params?: Record<string, string | number>) => tRuntime(messages, key as MessageKey, params);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Match { sport: string; cfg: unknown; lineups: LineupPair; opened: readonly Spec[] }
const people = (side: string) => ({ entrantId: side, slots: Array.from({ length: 11 }, (_, i) => ({ personId: `${side}-${i + 1}`, slot: "starting" as const, orderNo: i + 1 })) });
const LINEUPS: LineupPair = { home: people("H"), away: people("A") };
const engineOf = (sport: string) => resolveModuleClient(sport, builtinModules.find(({ key }) => key === sport)!.version);
function matchOf(sport: string, preset?: unknown, opened: readonly Spec[] = [["core.start"]]): Match {
  const found = builtinModules.find(({ key }) => key === sport)!;
  const cfg = found.configSchema.parse(preset ?? (sport === "generic" ? { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: true } : Object.values(found.variants)[0]));
  return { sport, cfg, lineups: LINEUPS, opened };
}

type Server = ReturnType<typeof serverOf>;
/** As the product's (`append-event.ts`): first the number of the entry, then whether what it replaces or takes back still counts, then the rules. */
function serverOf(match: Match) {
  const server = ledger(engineOf(match.sport), match.cfg, match.lineups, match.opened);
  /** `answers`: after so many the network is gone. */
  const scripted = { asked: 0, answers: Number.POSITIVE_INFINITY, refuses: (() => false) as (post: (typeof server.posts)[number]) => boolean };
  const fetchFn: typeof fetch = async (input, init) => {
    const post = init?.method === "POST" ? (JSON.parse(String(init.body)) as (typeof server.posts)[number]) : null;
    const target = post?.type === "core.void" ? post.payload.event_id : post?.replaces_event_id;
    const undone = !server.offline && post?.expected_seq === server.rows.length && target !== undefined && server.rows.some((row) => row.voids_event_id === target);
    const answer = await (undone ? new Response(JSON.stringify({ ok: false, error: { code: "UNDO_ALREADY_VOIDED", message: "raw" } }), { status: 409 }) : server.fetchFn(input, init));
    if (post !== null && ++scripted.asked === scripted.answers) server.offline = true;
    return answer;
  };
  server.refusing = (post) => post.expected_seq === server.rows.length && scripted.refuses(post);
  return Object.assign(server, { scripted, over: deviceLinkTransport("dl_secret", { fetchFn }) });
}

function mount(match: Match, server: Server, queueDbName: string) {
  let latest!: UsePadPipelineResult;
  const Probe = (props: { params: UsePadPipelineParams }) => ((latest = usePadPipeline(props.params)), null);
  const island = renderIsland(Probe, {
    params: {
      fixtureId: "fx-1", module: engineOf(match.sport), cfg: match.cfg, lineups: match.lineups, identity: { recordedBy: null, deviceLinkId: "dl-1" },
      transport: server.over, auth: { kind: "device_link", token: "dl_secret" }, queueDbName, initialEvents: server.rows.map(envelopeOf),
      streamFetchFn: (async () => new Response(JSON.stringify({ ok: true, data: { token: "t", channel: "c" } }))) as typeof fetch,
      streamConnector: { connect: ({ onStatus }) => (onStatus(true), { unsubscribe: () => {} }) },
    },
  });
  return {
    get current() { return latest; },
    /** The page is gone, and the next one has the same queue. */
    leave: () => {
      island.unmount();
      stores.set(queueDbName, { ...stores.get(queueDbName)! });
    },
  };
}

const KNOWN = ["recorded before the page was loaded", "recorded on this page", "not sent yet"] as const;
const RELOAD = ["never", "before the first answer", "after the first answer", "after the second answer"] as const;
const BETWEEN = ["nothing", "another entry", "an entry and its Undo"] as const;
interface Play {
  match: Match;
  type: string;
  /** The entry, and what each change makes of it. */
  versions: readonly Payload[];
  refused: ReadonlySet<number>;
  known?: (typeof KNOWN)[number];
  reload?: (typeof RELOAD)[number];
  between?: (typeof BETWEEN)[number];
  undo?: boolean;
  /** Another scorer takes the entry back while the changes wait. */
  theirVoid?: boolean;
}
let n = 0;

/** What of it stands on the server in the end, and what is wrong with the rest. */
async function play({ match, type, versions, refused, known = "recorded on this page", reload = "never", between = "nothing", undo = false, theirVoid = false }: Play) {
  const server = serverOf(match);
  const name = `change-on-change-${++n}`;
  if (known === "recorded before the page was loaded") server.theirs(type, versions[0]!);
  let pad = mount(match, server, name);
  await pass(0);
  if (known === "not sent yet") server.offline = true;
  if (known !== "recorded before the page was loaded") await pad.current.submit(type, versions[0]);
  await pass(1_000);
  const entry = pad.current.events.findLast((event) => event.type === type)!.id;
  if (known !== "not sent yet") expect(entry, "rig: the entry is recorded").toMatch(/^srv-/);
  server.offline = true;
  let last = entry;
  for (const [i, version] of versions.slice(1).entries()) {
    const made = await pad.current.submitCorrection(type, version, last, HOLD_MS, () => void pad.current.retryDrain());
    last = made!.heldId;
    await pass(HOLD_MS + 100);
    if (i > 0 || between === "nothing") continue;
    await pad.current.submit("core.note", { text: "between" });
    await pass(1_000);
    if (between === "an entry and its Undo") await pad.current.submit("core.void", { event_id: pad.current.events.findLast((event) => event.type === "core.note")!.id });
    await pass(1_000);
  }
  if (undo) await pad.current.submit("core.void", { event_id: last });
  await pass(1_000);
  if (theirVoid) server.takeBack(entry);
  const again = async () => {
    pad.leave();
    pad = mount(match, server, name);
    await pass(0);
  };
  if (reload === "before the first answer") await again();
  const before = server.scripted.asked;
  server.scripted.answers = before + Math.max(0, RELOAD.indexOf(reload) - 1);
  const lost = new Set<number>();
  server.scripted.refuses = (post) => {
    const version = post.type === type ? versions.findIndex((payload) => same(payload, post.payload)) : -1;
    return refused.has(version) && lost.add(version).has(version);
  };
  server.offline = false;
  await pad.current.retryDrain();
  await pass(1_000);
  const wrong: string[] = [];
  const foldOf = (events: Parameters<typeof foldMatch>[3]) => foldMatch(engineOf(match.sport), match.cfg, match.lineups, events);
  const left = versions.filter((_, i) => !lost.has(i));
  if (reload.startsWith("after")) {
    // Until the network is back the pad shows the last change of those that are not refused yet, once, and the score of it. Not looked at: with another
    // scorer's Undo, which this pad has read or not; and with none of them left, when an Undo of nothing can wait for its turn.
    const { events, state } = pad.current;
    if (!theirVoid && left.length > 0) {
      const shown = events.filter((event) => event.type === type && !events.some((other) => other.voids === event.id)).map(({ payload }) => payload);
      if (!same(shown, undo ? [] : left.slice(-1))) wrong.push(`the pad shows ${JSON.stringify(shown)}`);
      if (!same(state, foldOf(events))) wrong.push("the pad shows another score than that of its list");
    }
    await again();
    server.offline = false;
    await pad.current.retryDrain();
  }
  await pass(2 * 60_000);
  if ((await stores.get(name)!.list()).length > 0) wrong.push("something is left in the queue");
  if (!same(pad.current.state, foldOf(server.rows.map(envelopeOf)))) wrong.push("the pad does not show what the server has");
  const notes = server.standing().filter((row) => row.type === "core.note").length;
  if (notes !== (between === "another entry" ? 1 : 0)) wrong.push(`${notes} of the other entry`);
  // The page that was told is gone when it was loaded again after the answer.
  if (!undo && !reload.startsWith("after") && (theirVoid || refused.has(versions.length - 1)) && pad.current.lastRejection === null) wrong.push("refused, and nothing was said");
  const standing = server.standing().filter((row) => row.type === type).map(({ payload }) => payload);
  pad.leave();
  return { standing, wrong, asked: server.scripted.asked - before };
}

/** The last one that the server took, and never two. */
const expected = ({ versions, refused, known, undo, theirVoid }: Play): Payload[] => {
  const taken = versions.filter((_, i) => (i === 0 && known !== "not sent yet") || !refused.has(i));
  return undo || theirVoid ? [] : taken.slice(-1);
};
/** Every way to refuse some of these. */
const refusals = (indices: readonly number[]) => Array.from({ length: 2 ** indices.length }, (_, bits) => new Set(indices.filter((_index, i) => bits & (1 << i))));

async function sweep(plays: readonly Play[]) {
  const failed: string[] = [];
  let asked = 0;
  for (const one of plays) {
    const { standing, wrong, asked: posts } = await play(one);
    asked += posts;
    if (!same(standing, expected(one))) wrong.unshift(`${standing.length} stand: ${JSON.stringify(standing)}, not ${JSON.stringify(expected(one))}`);
    if (wrong.length > 0) failed.push(`${one.versions.length - 1} changes, refused [${[...one.refused]}] - ${wrong.join("; ")}`);
  }
  if (failed.length > 0) throw new Error(`${failed.length} of ${plays.length}:\n${failed.slice(0, 5).join("\n")}`);
  expect(asked, "rig: the server was asked about each of them").toBeGreaterThanOrEqual(plays.length);
}

describe("one to three changes of an entry, waiting, and any of them refused: never a second entry", () => {
  // single-sport: generic - the queue does not look at the type. Every sport's kinds of entry are below.
  const GENERIC = matchOf("generic");
  const versions = [{}, { person: "H-1" }, { person: "H-2" }, { person: "H-3" }].map((more): Payload => ({ by: "H", points: 1, ...more }));
  const plays = (more: Pick<Play, "known" | "reload" | "between" | "undo" | "theirVoid">): Play[] =>
    [1, 2, 3].flatMap((changes) =>
      refusals([0, 1, 2, 3].slice(more.known === "not sent yet" ? 0 : 1, changes + 1)).map((refused) => ({ match: GENERIC, type: "generic.score", versions: versions.slice(0, changes + 1), refused, ...more })),
    );
  const ways = KNOWN.flatMap((known) => RELOAD.flatMap((reload) => BETWEEN.flatMap((between) => [false, true].map((undo) => ({ known, reload, between, undo })))));

  it.each(ways)("the entry $known, loaded again $reload, between the changes $between, Undo $undo", async (way) => {
    const all = plays(way);
    expect(all).toHaveLength(way.known === "not sent yet" ? 28 : 14);
    await sweep(all);
  });

  it.each(RELOAD.flatMap((reload) => KNOWN.slice(0, 2).map((known) => ({ known, reload }))))("another scorer takes it back meanwhile: it does not come back. The entry $known, loaded again $reload", async (way) => {
    await sweep(plays({ ...way, theirVoid: true }));
  });

  // The storage of a phone is slow: a change is written while the refusal of the one before it is being worked off, and after it.
  it.each([{ storageMs: 0, from: 0, to: 900, step: 50 }, { storageMs: 20, from: 500, to: 1_000, step: 5 }])("the second is made while the first is being refused, at any moment: storage $storageMs ms", async ({ storageMs, from, to, step }) => {
    const seen = { before: 0, after: 0 };
    for (let at = from; at <= to; at += step) {
      const name = `change-race-${storageMs}-${at}`;
      const inner = memoryQueueStore();
      const slow = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A) => {
        if (storageMs > 0) await new Promise((resolve) => setTimeout(resolve, storageMs));
        return run(...args);
      };
      stores.set(name, { ...inner, put: slow(inner.put), delete: slow(inner.delete), list: slow(inner.list) });
      const server = serverOf(GENERIC);
      const pad = mount(GENERIC, server, name);
      await pass(1_000);
      await Promise.all([pad.current.submit("generic.score", versions[0]), pass(2_000)]);
      server.answerMs = 600;
      server.scripted.refuses = (post) => same(post.payload, versions[1]);
      const drain = () => void pad.current.retryDrain();
      const recorded = pad.current.events.findLast((event) => event.type === "generic.score")!.id;
      const [first] = await Promise.all([pad.current.submitCorrection("generic.score", versions[1], recorded, HOLD_MS, drain), pass(500)]);
      await pass(HOLD_MS - 500 + at);
      seen[pad.current.lastRejection === null ? "before" : "after"] += 1;
      await Promise.all([pad.current.submitCorrection("generic.score", versions[2], first!.heldId, HOLD_MS, drain), pass(60_000)]);
      expect(server.standing().filter((row) => row.type === "generic.score").map(({ payload }) => payload), `made after ${at} ms`).toEqual([versions[2]]);
      expect(await inner.list(), `made after ${at} ms`).toEqual([]);
      expect(pad.current.state, `made after ${at} ms`).toEqual(foldMatch(engineOf("generic"), GENERIC.cfg, GENERIC.lineups, server.rows.map(envelopeOf)));
      pad.leave();
    }
    expect([seen.before + seen.after, seen.before > 5, seen.after > 5], "rig: before the refusal, and after it").toEqual([(to - from) / step + 1, true, true]);
  });
});

describe("every kind of entry that a pad can complete later", () => {
  const shootout = (key: "hockey" | "icehockey"): Match => {
    const found = builtinModules.find((m) => m.key === key)!;
    const { cfg } = shootoutCfgOf(found as never);
    const { specs } = decidedShootout(found as never, cfg);
    return matchOf(key, cfg, specs.slice(0, specs.findIndex(([type]) => type === `${key}.shootout.attempt`)) as Spec[]);
  };
  const KICKS: Spec[] = [["core.start"], ["football.period", { phase: "HT" }], ["football.period", { phase: "FT" }]];
  const KINDS: readonly { type: string; payload: Payload; match?: Match }[] = [
    { type: "football.goal", payload: { by: "H" } },
    { type: "football.card", payload: { by: "H", color: "yellow" } },
    { type: "football.penalty", payload: { by: "H", outcome: "missed" } },
    { type: "football.shootout.kick", payload: { by: "H", scored: true }, match: matchOf("football", { shootout: true, extraTime: { enabled: false, halfMinutes: 15 } }, KICKS) },
    { type: "boardgame.result", payload: { winner: "H" } },
    { type: "carrom.board.summary", payload: { winner: "H", opponentCoinsLeft: 4 } },
    { type: "carrom.game.adjust", payload: { entrantId: "H", delta: 5, reason: "foul" } },
    { type: "generic.score", payload: { by: "H", points: 1 } },
    { type: "volleyball.rally", payload: { wonBy: "H", serving: "H" } },
    { type: "badminton.rally", payload: { wonBy: "H" } },
    { type: "tabletennis.rally", payload: { wonBy: "H", serving: "H" } },
    { type: "tennis.point", payload: { by: "H" } },
    ...(["hockey", "icehockey"] as const).flatMap((key) => [
      { type: `${key}.goal`, payload: { by: "H", ...(key === "hockey" ? { kind: "fg" } : {}) } },
      { type: `${key}.suspension.start`, payload: { by: "H", class: key === "hockey" ? "green" : "minor" } },
      { type: `${key}.set_piece`, payload: { by: "H", kind: key === "hockey" ? "pc" : "ps", outcome: "missed" } },
      { type: `${key}.shootout.attempt`, payload: { by: "H", scored: true }, match: shootout(key) },
    ]),
  ];
  const sportOf = (type: string) => type.split(".")[0]!;
  const viewOf = (match: Match, entry?: Spec): PadHostView => {
    const { rows } = ledger(engineOf(match.sport), match.cfg, match.lineups, [...match.opened, ...(entry === undefined ? [] : [entry])]);
    const events = rows.map(envelopeOf);
    const state = foldMatch(engineOf(match.sport), match.cfg, match.lineups, events);
    return {
      cfg: match.cfg, state, summary: engineOf(match.sport).summary(state), phase: "live", band: 3, entitlements: {}, squads: initSquads(match.lineups), events, lineups: match.lineups,
      personNames: Object.fromEntries([...match.lineups.home.slots, ...match.lineups.away.slots].map(({ personId }) => [personId, personId])), contextOverrides: {}, stageKind: null, canOrganise: true, entrantNames: {},
    };
  };
  const asks = (match: Match, view: PadHostView, type: string, payload: Payload) => resolvePad(match.sport, en).dock(type, view, payload)?.chips.filter(({ kind }) => kind !== "flag") ?? [];

  it("names every kind that a pad has an answer for", () => {
    const missing: string[] = [];
    let looked = 0;
    for (const { key, eventSchemas } of builtinModules) {
      const match = matchOf(key);
      for (const type of Object.keys(eventSchemas ?? {})) {
        looked += 1;
        if (KINDS.some((kind) => kind.type === type)) continue;
        if (asks(match, viewOf(match), type, { by: "H", winner: "H", wonBy: "H", entrantId: "H" }).length > 0) missing.push(type);
      }
    }
    expect([missing, looked > 40]).toEqual([[], true]);
  });

  it.each(KINDS)("$type", async ({ type, payload, match = matchOf(sportOf(type)) }) => {
    // What the pad itself writes for three answers, each on top of the one before.
    const view = viewOf(match, [type, payload]);
    const versions: Payload[] = [payload];
    while (versions.length < 4) {
      const last = versions.at(-1)!;
      const next = [last, payload].flatMap((from) => asks(match, view, type, from)).map((chip) => chip.mutate(last)).find((made) => !versions.some((version) => same(version, made)));
      expect(next, `rig: change ${versions.length} of ${type}`).toBeDefined();
      versions.push(next!);
    }
    const all = (["never", "after the first answer"] as const).flatMap((reload) => refusals([1, 2, 3]).map((refused): Play => ({ match, type, versions, refused, reload })));
    expect(all).toHaveLength(16);
    await sweep(all);
  });
});
