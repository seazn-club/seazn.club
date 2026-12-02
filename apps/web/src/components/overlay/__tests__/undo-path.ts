// Per-sport overlay groups 1-2 G3u — the R40 undo driver (a NON-test module, the `_ledgers.ts` convention).
//
// WHAT IS REAL. A ledger is written through the engine's own schemas and the write path's strict fold gate (`newLedger`); the
// route's answer for it is the loader's OWN pure body (`wireOf`: `foldOverlay` → `buildOverlayRecent` → `group1WireOf` →
// `projectOverlayLiveData`, the very chain `loadOverlayLiveData` runs after its I/O), bounded at any tip (`lastSeq`, rule 6);
// the stage is the REAL `OverlayStage` / `PhoneOverlayStage` (the core → `stageRead` / `nextBaselines` / `stageIncoming` →
// `useMomentQueue`), the channel is `_live-harness.ts`'s manual one, and what the page READS is the id the core stamps on its
// root (`data-onair`, `data-onair-phase`). The ONE substitution is the network hop: `fetchOverlayFixture` is the caller's
// `live.snapshot` (a test's hoisted `vi.mock`), so each read hands the page the next `wireOf` answer.
//
// WHAT IS NOT (see the task report): the database. The sponsor plan (`sponsor_assignments` rows), the cricket bundle and the
// write path's HTTP envelope are DB-gated; the rows that need them are named in the test file's `DB_OWED` list.
import type { ReactElement } from "react";
import { vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { momentsFor, type OverlayMoment } from "@/lib/overlay-moments";
import en from "@/dictionaries/en/public.json";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../moment-timing";
import { momentIdOf } from "../moment-queue";
import { expandDesigns } from "./_design-tree";
import { manualChannel, type ManualChannel } from "./_live-harness";

/** Both page paths, `host=phone` FIRST (R53): the primary host. */
export const HOSTS = ["phone", "browser"] as const;
export type Host = (typeof HOSTS)[number];

/** The fake network hop: the stage's `fetchOverlayFixture` answers `snapshot` (hoisted by the test). */
export interface LiveBag {
  snapshot: OverlayLiveData | null;
}

/** The page clock's step: a phase lasts at least a fold (250 ms), so no phase is missed at 100. */
export const STEP_MS = 100;
export const FOLD_MS = OVERLAY_MOMENT_FOLD_MS;
export const HOLD_MS = OVERLAY_MOMENT_HOLD_MS;
/** A slab beat as the queue plays it: fold in, hold, fold out. */
export const BEAT_MS = FOLD_MS + HOLD_MS + FOLD_MS;
/** Sampling grain, twice (start and end of a measured span) — a measurement tolerance, not a behaviour. */
export const TOLERANCE_MS = 2 * STEP_MS + 20;
/** The longest a row waits for quiet: eight beats cover a queue of four double-beat slabs. */
export const QUIET_MS = 8 * BEAT_MS;

export const SIDE_SHORTS: readonly [string, string] = ["HOM", "AWY"];
const dict = en as Record<string, string>;
const MSG = (key: string): string => key;

export interface OnAir {
  id: string;
  phase: string;
}
export interface Entry {
  id: string;
  phase: string;
  at: number;
}

export interface Page {
  host: Host;
  rig: LedgerRig;
  channel: ManualChannel;
  /** Every (id, phase) change since the mount. */
  log: Entry[];
  /** How many reads the page made, and how many times it was sampled (anti-vacuity). */
  reads: number;
  samples: number;
  /** One read: the route answers `wire`, the channel nudges once. */
  read(wire: OverlayLiveData): Promise<void>;
  /** Walk the page clock `ms` forward, sampling every step. */
  watch(ms: number): Promise<void>;
  /** Walk the clock until `pred` holds, or fail by name. */
  until(what: string, pred: () => boolean, budgetMs?: number): Promise<void>;
  /** Walk the clock until nothing is on air. */
  idle(): Promise<void>;
  onAir(): OnAir | null;
  /** How many times `id` entered `hold`. */
  holds(id: string): number;
  /** How many holds whose id names the ledger seq `seq` (a double beat holds twice). */
  holdsOfSeq(seq: number): number;
  /** Every id that entered `hold`, in order. */
  heldIds(): string[];
  tree(): ReactElement[];
  unmount(): void;
}

const seqOfId = (id: string): number => Number(id.slice(0, id.indexOf(":")));

function sampleOf(tree: readonly ReactElement[]): OnAir | null {
  const root = tree.find((el) => (el.props as Record<string, unknown>)["data-testid"] === "ovl-root");
  if (root === undefined) throw new Error("the stage drew no ovl-root");
  const p = root.props as Record<string, unknown>;
  if (!("data-onair" in p)) throw new Error("the core's root carries no data-onair: the page cannot be read");
  const id = String(p["data-onair"]);
  return id === "" ? null : { id, phase: String(p["data-onair-phase"]) };
}

/** What a never-answering network does to the loopback phase endpoint (the programme phase stays unknown). */
export function neverAnswering(): void {
  vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) =>
    new Promise<Response>((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
  );
}

/** Mounts the REAL stage on `host` over the server render `wire` (the mount snapshot: its `lastSeq` is the baseline). */
export async function mountPage(o: { rig: LedgerRig; host: Host; wire: OverlayLiveData; live: LiveBag; sportKey?: string }): Promise<Page> {
  const channel = manualChannel();
  o.live.snapshot = o.wire;
  const props: OverlayStageProps = {
    fixtureId: "fx-g3u",
    initial: o.wire,
    realtime: false,
    sportKey: o.sportKey ?? o.rig.key,
    sides: [
      { id: o.rig.home, name: "Home XI" },
      { id: o.rig.away, name: "Away XI" },
    ],
    startLabel: null,
    dict,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    overlayKey: "g3u-key",
    ...(o.host === "phone" ? { host: "phone" as const } : {}),
    liveDeps: channel.deps,
  };
  const Stage = o.host === "phone" ? PhoneOverlayStage : OverlayStage;
  const island = renderIsland<OverlayStageProps>(Stage, props, expandDesigns);
  const page: Page = {
    host: o.host,
    rig: o.rig,
    channel,
    log: [],
    reads: 0,
    samples: 0,
    tree: () => island.tree(),
    unmount: () => island.unmount(),
    onAir: () => sampleOf(island.tree()),
    async read(wire) {
      o.live.snapshot = wire;
      page.reads++;
      channel.changed();
      await vi.advanceTimersByTimeAsync(0);
      record();
    },
    async watch(ms) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        await vi.advanceTimersByTimeAsync(Math.min(STEP_MS, end - Date.now()));
        record();
      }
    },
    async until(what, pred, budgetMs = QUIET_MS) {
      record();
      const end = Date.now() + budgetMs;
      while (!pred()) {
        if (Date.now() >= end) throw new Error(`${o.host}: never ${what} within ${budgetMs} ms — the log's tail: ${tail(page)}`);
        await vi.advanceTimersByTimeAsync(STEP_MS);
        record();
      }
    },
    async idle() {
      await page.until("idle", () => page.onAir() === null);
    },
    holds: (id) => page.log.filter((e) => e.phase === "hold" && e.id === id).length,
    holdsOfSeq: (seq) => page.log.filter((e) => e.phase === "hold" && seqOfId(e.id) === seq).length,
    heldIds: () => page.log.filter((e) => e.phase === "hold").map((e) => e.id),
  };
  let last: OnAir | null = null;
  function record(): void {
    page.samples++;
    const s = sampleOf(island.tree());
    if ((s?.id ?? "") === (last?.id ?? "") && (s?.phase ?? "") === (last?.phase ?? "")) return;
    page.log.push({ id: s?.id ?? "", phase: s?.phase ?? "idle", at: Date.now() });
    last = s;
  }
  await vi.advanceTimersByTimeAsync(0); // the join and its read
  record();
  return page;
}

const tail = (p: Page, n = 8): string =>
  p.log
    .slice(-n)
    .map((e) => `${e.at}:${e.id || "-"}/${e.phase}`)
    .join(" ");

/** The moments the moment RULES raise for the event at `seq` over `wire`'s own window (the declared rules, never a typed
 *  count): how many beats the page owes it. */
export function momentsAt(sportKey: string, wire: OverlayLiveData, seq: number): OverlayMoment[] {
  return momentsFor(sportKey, wire.recent ?? [], 0, MSG, SIDE_SHORTS).filter((m) => m.seq === seq);
}
export const idsAt = (sportKey: string, wire: OverlayLiveData, seq: number): string[] => momentsAt(sportKey, wire, seq).map(momentIdOf);

/** The route's answer for `rig`'s ledger bounded at `lastSeq` (default the tip): a KNOWN read (`fellBack` absent). */
export function route(rig: LedgerRig, lastSeq?: number): OverlayLiveData {
  const w = wireOf(rig, lastSeq === undefined ? {} : { lastSeq });
  if (w.fellBack !== undefined) throw new Error("rig: the route's own answer carries fellBack");
  return w;
}

/**
 * A wire stripped of everything that names a ledger POSITION or a wall instant derived from one: the voided ledger holds the
 * undone event and its void, so every later seq (and the `recordedAt` the clock anchor is read from, and each window event's `at` stamp) is shifted against the
 * twin that never had them. What is left is the STATE the page draws from (score, counts, intermission, the shoot-out,
 * columns, the toss, the window's content). `canon` lists what it drops, so a test can assert that the dropped keys are all it dropped.
 */
export const POSITION_KEYS = ["seq", "rootSeq", "lastSeq", "decidedSeq", "anchorAtWallMs", "openedSeq", "matchStartedAtMs", "at", "elapsed"] as const;
export function canon(wire: OverlayLiveData): unknown {
  const drop = new Set<string>(POSITION_KEYS);
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([k]) => !drop.has(k))
          .map(([k, x]) => [k, walk(x)]),
      );
    }
    return v;
  };
  return walk(JSON.parse(JSON.stringify(wire)));
}
