// The groups 1-2 overlay SEAM kit (per-sport overlay groups 1-2, G8): what `walkthrough/group12-overlay-seam.spec.ts` (and the ice hockey
// case in `cricket-overlay-seam-compositor.spec.ts`) share. NOT a spec. Sibling of `overlay-seam-kit.ts` (cricket's), which it reuses for
// the clock (`hostLag`, `undoPullMs`, the push and write budgets), the paired phone session, the assignment and airing readers.
//
// FOUR THINGS:
//   1. THE ENGINE'S OWN FOLD, node-side (`foldSummary`): the module's `foldMatch` + `summaryOf` over the fixture's `score_events` (voids and
//      Corrects resolved by the engine), the cfg the fixture was SCORED under and its lineups - the number every page read is held to,
//      never typed and never read off the page under test.
//   2. THE PAGE'S RECORDER (`installG12Recorder`): one init script that keeps, on the page's own `performance.now()` clock and per frame and
//      per DOM mutation, what a group 1/2 design has ON SCREEN - the break card, the slab (by `data-seq`, with every word it wore), the
//      sponsor card, the score cells, the clock word, the tracker, the toss card, the stale marker. A pair that is never on screen together is
//      proven by a COUNT of frames observed (the positive pair beside it), never by a lucky sample.
//   3. THE SEED (`seedG12Rig`): a rosterless started fixture of any group 1/2 sport (`seedUndoOverlayFixture`), the sponsors ticked at the
//      tiers a test names, the dial on Busy, the match code minted.
//   4. THE SCORING: `sendEvent` (the scorer's API), `voidEvent` (the pad's Undo), `correctEvent` (the pad's atomic Correct, R55: ONE request
//      naming `replaces_event_id`).
import { readFileSync } from "node:fs";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { foldMatchWithStoppage, summaryOf, type EventEnvelope, type LineupPair, type ScoreSummary } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { apiJson, fixturePath, withDb } from "../helpers";
import { seedUndoOverlayFixture, sendEvent, type OverlayRig } from "../overlay-kit";
import { phoneKeyOf, phoneOverlayPath, type SeamRig } from "./overlay-seam-kit";
import { OVERLAY_KEY_PARAM } from "../../src/lib/realtime-purpose";
import type { SponsorTier } from "../../src/lib/sponsor-tiers";

export { sendEvent };

// ---------------------------------------------------------------------------------------------------------------------
// THE ENGINE'S FOLD, node-side.
// ---------------------------------------------------------------------------------------------------------------------
/** The engine's `ScoreSummary` for the fixture's ledger as it stands NOW. A fixture with no snapshot has not been scored: a premise failure
 *  by name, never a default cfg (a fold under a guessed cfg would be the page's number under test restated). */
export async function foldSummary(fixtureId: string): Promise<ScoreSummary> {
  const loaded = await withDb(async (sql) => {
    const [fx] = await sql<{ config_snapshot: unknown; home: string | null; away: string | null; sport_key: string }[]>`
      select f.config_snapshot, f.home_entrant_id as home, f.away_entrant_id as away, d.sport_key
        from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`;
    const events = await sql<
      { id: string; seq: number; type: string; payload: unknown; recorded_at: Date; recorded_by: string | null; voids_event_id: string | null; replaces_event_id: string | null }[]
    >`select id, seq, type, payload, recorded_at, recorded_by, voids_event_id, replaces_event_id from score_events where fixture_id = ${fixtureId} order by seq`;
    return { fx, events };
  });
  expect(loaded.fx, `premise: fixture ${fixtureId} exists`).toBeTruthy();
  expect(loaded.fx!.config_snapshot, "premise: the fixture has been scored, so it holds the cfg it was scored under (V347)").toBeTruthy();
  expect(loaded.fx!.home && loaded.fx!.away, "premise: both entrants are seated").toBeTruthy();
  const sportModule = builtinModules.find((m) => m.key === loaded.fx!.sport_key);
  expect(sportModule, `premise: the engine registry holds ${loaded.fx!.sport_key}`).toBeTruthy();
  const cfg = sportModule!.configSchema.parse(loaded.fx!.config_snapshot);
  // A rosterless fixture (the pad's own case): two seats with no lineup slots.
  const lineups: LineupPair = { home: { entrantId: loaded.fx!.home!, slots: [] }, away: { entrantId: loaded.fx!.away!, slots: [] } };
  const events = loaded.events.map((r) => ({
    id: r.id,
    fixtureId,
    seq: r.seq,
    type: r.type,
    payload: r.payload,
    recordedAt: r.recorded_at.toISOString(),
    recordedBy: r.recorded_by,
    ...(r.voids_event_id ? { voids: r.voids_event_id } : {}),
    ...(r.replaces_event_id ? { replaces: r.replaces_event_id } : {}),
  })) as EventEnvelope[];
  // Engine 12.0.0: the summary over the WHOLE fold (its kernel facts, an active Time included).
  return summaryOf(sportModule as never, foldMatchWithStoppage(sportModule as never, cfg as never, lineups, events));
}

/** Kicks per side before sudden death, as the ENGINE's cfg rule says it for this fixture (the snapshot the fixture was scored under), never
 *  typed: the shoot-out tracker's dots and its sudden-death flag are held to it. */
export async function shootoutAttempts(fixtureId: string): Promise<number> {
  const [fx] = await withDb((sql) => sql<{ config_snapshot: unknown; sport_key: string }[]>`
    select f.config_snapshot, d.sport_key from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`);
  expect(fx?.config_snapshot, `premise: fixture ${fixtureId} holds the cfg it was scored under`).toBeTruthy();
  const sportModule = builtinModules.find((m) => m.key === fx!.sport_key);
  expect(sportModule, `premise: the engine registry holds ${fx!.sport_key}`).toBeTruthy();
  const cfg = sportModule!.configSchema.parse(fx!.config_snapshot) as { shootout?: { attempts?: number } | null };
  const attempts = cfg.shootout?.attempts;
  expect(Number.isInteger(attempts) && attempts! > 0, `premise: ${fx!.sport_key}'s cfg declares a shoot-out (attempts ${String(attempts)})`).toBe(true);
  return attempts!;
}

/** The set design box's newest cell values, `st-cell-<side>-<kind>` -> text. Only the kinds with ONE cell per side are meaningful (`won`, `live`,
 *  `points`); the `set` kind repeats per finished set and the last one wins here. A cell the box does not draw is absent (undefined). */
export function boxCells(rec: G12Record): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (rec.box.at(-1)?.cells ?? "").split("|")) {
    const i = pair.indexOf("=");
    if (i > 0) out[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return out;
}

/** The big figure a side's bug / box row carries: the first token of the summary line (`splitLine`'s rule: "3 (pens 4)" -> "3"). */
export const bigOf = (line: string): string => line.split(" ")[0] ?? line;

/** The size the sport's module DECLARES for a natural break (the engine's own declaration, never typed). */
export function breakSizeOf(sportKey: string, kind: string): "minor" | "major" {
  const declared = builtinModules.find((m) => m.key === sportKey)?.naturalBreaks?.kinds.find((k) => k.kind === kind);
  if (declared === undefined) throw new Error(`${sportKey} declares no "${kind}" break`);
  return declared.size;
}

/** The English dictionary's word for `key` (the specs' pages are read in English: the org's default locale). */
export function enWord(key: string): string {
  const dict = JSON.parse(readFileSync(new URL("../../src/dictionaries/en/public.json", import.meta.url), "utf8")) as Record<string, string>;
  const word = dict[key];
  if (word === undefined) throw new Error(`the English public dictionary has no "${key}"`);
  return word;
}

// ---------------------------------------------------------------------------------------------------------------------
// THE PAGE'S RECORDER.
// ---------------------------------------------------------------------------------------------------------------------
export interface G12Record {
  frames: number;
  /** Frames (rAF) that held a break card, and a sponsor card - the POSITIVE pair of the co-presence counts. */
  breakCardFrames: number;
  sponsorCardFrames: number;
  /** Frames and mutation callbacks that saw a break card AND a sponsor card together. */
  coPresentFrames: number;
  coPresentMutations: number;
  /** The root's on-air id and phase, a new entry each time either changes (`""` = nothing on air). */
  onair: { t: number; id: string; phase: string }[];
  /** The break card (`ovl-break-card`), a new entry each time kind / phase / seq changes (`present` false = gone). */
  breakCard: { t: number; present: boolean; kind: string | null; phase: string | null; seq: string | null }[];
  /** The slab (`overlay-moment`): kind, data-seq, phase and the WORD it wears, a new entry on each change. */
  slab: { t: number; present: boolean; kind: string | null; seq: string | null; phase: string | null; word: string | null; time: string | null }[];
  /** The sponsor card, a new entry each time it changes. */
  sponsor: { t: number; present: boolean; style: string | null; tier: string | null; phase: string | null }[];
  /** The two bug score numerals (clock-and-goal: `cg-score-0/1`), a new entry each time either changes. */
  scores: { t: number; home: string | null; away: string | null }[];
  /** The set design's box cells, as `st-cell-<side>-<kind>=<text>` pairs joined, a new entry on each change. */
  box: { t: number; cells: string }[];
  /** The clock cell's word (`cg-clock-word`), a new entry on each change. */
  clock: { t: number; word: string | null }[];
  /** The toss card (`ovl-toss-card`): present + its side, a new entry on each change. */
  toss: { t: number; present: boolean; side: string | null; phase: string | null }[];
  /** The stale marker (`ovl-stale`), a new entry on each change. */
  stale: { t: number; present: boolean }[];
  /** `document.title`, a new entry each time it changes. */
  titles: { t: number; title: string }[];
  transport: string | null;
}

/** The in-page recorder. Serialised by `addInitScript`: self-contained, runs before any of the app's code. */
export function installG12Recorder(): void {
  const rec: G12Record = {
    frames: 0, breakCardFrames: 0, sponsorCardFrames: 0, coPresentFrames: 0, coPresentMutations: 0,
    onair: [], breakCard: [], slab: [], sponsor: [], scores: [], box: [], clock: [], toss: [], stale: [], titles: [], transport: null,
  };
  (window as unknown as { __g12: G12Record }).__g12 = rec;
  const q = (sel: string): Element | null => document.querySelector(sel);
  const txt = (sel: string): string | null => {
    const el = q(sel);
    return el === null ? null : (el.textContent ?? "").trim();
  };
  const note = () => {
    const t = performance.now();
    const root = q('[data-testid="ovl-root"]');
    if (root !== null) rec.transport = root.getAttribute("data-transport");
    const id = root?.getAttribute("data-onair") ?? "";
    const phase = root?.getAttribute("data-onair-phase") ?? "";
    const lastAir = rec.onair.at(-1);
    if (lastAir === undefined || lastAir.id !== id || lastAir.phase !== phase) rec.onair.push({ t, id, phase });

    const bc = q('[data-testid="ovl-break-card"]');
    const b = { present: bc !== null, kind: bc?.getAttribute("data-kind") ?? null, phase: bc?.getAttribute("data-phase") ?? null, seq: bc?.getAttribute("data-seq") ?? null };
    const lb = rec.breakCard.at(-1);
    if (lb === undefined || lb.present !== b.present || lb.kind !== b.kind || lb.phase !== b.phase || lb.seq !== b.seq) rec.breakCard.push({ t, ...b });

    const sl = q('[data-testid="overlay-moment"]');
    const s = {
      present: sl !== null,
      kind: sl?.getAttribute("data-kind") ?? null,
      seq: sl?.getAttribute("data-seq") ?? null,
      phase: sl?.getAttribute("data-phase") ?? null,
      word: txt('[data-testid="overlay-moment-word"]'),
      time: txt('[data-testid="overlay-moment-time"]'),
    };
    const ls = rec.slab.at(-1);
    if (ls === undefined || ls.present !== s.present || ls.kind !== s.kind || ls.seq !== s.seq || ls.phase !== s.phase || ls.word !== s.word || ls.time !== s.time) rec.slab.push({ t, ...s });

    const card = q('[data-testid="ovl-sponsor-card"]');
    const sp = { present: card !== null, style: card?.getAttribute("data-style") ?? null, tier: card?.getAttribute("data-tier") ?? null, phase: card?.getAttribute("data-phase") ?? null };
    const lsp = rec.sponsor.at(-1);
    if (lsp === undefined || lsp.present !== sp.present || lsp.style !== sp.style || lsp.tier !== sp.tier || lsp.phase !== sp.phase) rec.sponsor.push({ t, ...sp });

    const home = txt('[data-testid="cg-score-0"]');
    const away = txt('[data-testid="cg-score-1"]');
    const lsc = rec.scores.at(-1);
    if (lsc === undefined || lsc.home !== home || lsc.away !== away) rec.scores.push({ t, home, away });

    const cells = [...document.querySelectorAll('[data-testid^="st-cell-"]')]
      .map((el) => `${el.getAttribute("data-testid")}=${(el.textContent ?? "").trim()}`)
      .join("|");
    const lbx = rec.box.at(-1);
    if (lbx === undefined || lbx.cells !== cells) rec.box.push({ t, cells });

    const word = txt('[data-testid="cg-clock-word"]');
    const lc = rec.clock.at(-1);
    if (lc === undefined || lc.word !== word) rec.clock.push({ t, word });

    const toss = q('[data-testid="ovl-toss-card"]');
    const tt = { present: toss !== null, side: toss?.getAttribute("data-side") ?? null, phase: toss?.getAttribute("data-phase") ?? null };
    const lt = rec.toss.at(-1);
    if (lt === undefined || lt.present !== tt.present || lt.side !== tt.side || lt.phase !== tt.phase) rec.toss.push({ t, ...tt });

    const stale = q('[data-testid="ovl-stale"]') !== null;
    if (rec.stale.at(-1)?.present !== stale) rec.stale.push({ t, present: stale });

    const title = document.title;
    if (title !== "" && rec.titles.at(-1)?.title !== title) rec.titles.push({ t, title });
    return { breakCard: bc !== null, sponsorCard: card !== null };
  };
  new MutationObserver(() => {
    const seen = note();
    if (seen.breakCard && seen.sponsorCard) rec.coPresentMutations++;
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const frame = () => {
    rec.frames++;
    const seen = note();
    if (seen.breakCard) rec.breakCardFrames++;
    if (seen.sponsorCard) rec.sponsorCardFrames++;
    if (seen.breakCard && seen.sponsorCard) rec.coPresentFrames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  note();
}

export const pullG12 = (page: Page): Promise<G12Record> => page.evaluate(() => (window as unknown as { __g12: G12Record }).__g12);

/** Poll the recorder until `pick` answers a value; answers it. */
export async function waitG12<T>(page: Page, pick: (r: G12Record) => T | null | undefined | false, message: string, timeout: number): Promise<T> {
  await expect.poll(async () => (pick(await pullG12(page)) ? "found" : "pending"), { message, timeout, intervals: [100] }).toBe("found");
  return pick(await pullG12(page)) as T;
}

/** How long a slab with `data-seq` seq was on screen, and every word it wore, off the recorder. `holds` = how many separate on-air spells
 *  (a leave and a return is TWO), `phases` the phases seen. */
export function slabLife(rec: Pick<G12Record, "slab">, seq: number): { holds: number; words: string[]; kinds: string[]; times: string[]; ms: number; leftAt: number | null } {
  const mine = rec.slab.map((e, i) => ({ e, next: rec.slab[i + 1] })).filter(({ e }) => e.present && e.seq === String(seq));
  const spells: number[][] = [];
  rec.slab.forEach((e, i) => {
    if (e.present && e.seq === String(seq)) {
      const prev = rec.slab[i - 1];
      if (prev !== undefined && prev.present && prev.seq === String(seq)) spells.at(-1)!.push(i);
      else spells.push([i]);
    }
  });
  const words = [...new Set(mine.map(({ e }) => e.word).filter((w): w is string => w !== null && w !== ""))];
  const kinds = [...new Set(mine.map(({ e }) => e.kind).filter((k): k is string => k !== null))];
  const times = [...new Set(mine.map(({ e }) => e.time).filter((x): x is string => x !== null && x !== ""))];
  const ms = spells.reduce((acc, ix) => {
    const last = ix.at(-1)!;
    const end = rec.slab[last + 1]?.t ?? rec.slab[last]!.t;
    return acc + (end - rec.slab[ix[0]!]!.t);
  }, 0);
  // A spell that reached the HOLD phase is one HOLD (the hold is what a viewer reads); the fold in and out are its edges.
  const held = spells.filter((ix) => ix.some((i) => rec.slab[i]!.phase === "hold")).length;
  // When the LAST spell ended: the entry after its last frame (null = still on screen, or never aired).
  const lastSpell = spells.at(-1);
  const leftAt = lastSpell === undefined ? null : (rec.slab[lastSpell.at(-1)! + 1]?.t ?? null);
  return { holds: held, words, kinds, times, ms, leftAt };
}

/** The break card spells for a `data-kind`: how many separate spells reached `hold`, and how long the hold phase lasted (first hold entry to
 *  the next entry). */
export function breakCardLife(rec: Pick<G12Record, "breakCard">, kind: string): { spells: number; holdMs: number | null } {
  let spells = 0;
  let holdMs: number | null = null;
  rec.breakCard.forEach((e, i) => {
    if (!e.present || e.kind !== kind) return;
    const prev = rec.breakCard[i - 1];
    if (prev !== undefined && prev.present && prev.kind === kind && prev.seq === e.seq) {
      if (e.phase === "hold" && prev.phase !== "hold") {
        const next = rec.breakCard[i + 1];
        if (next !== undefined) holdMs = next.t - e.t;
      }
      return;
    }
    spells++;
    if (e.phase === "hold") {
      const next = rec.breakCard[i + 1];
      if (next !== undefined) holdMs = next.t - e.t;
    }
  });
  return { spells, holdMs };
}

// ---------------------------------------------------------------------------------------------------------------------
// THE SEED.
// ---------------------------------------------------------------------------------------------------------------------
export interface G12Spec {
  sportKey: string;
  variantKey: string;
  entrantKind: "individual" | "team";
  prefix: string;
  /** false = leave the match unstarted (tennis writes its toss BEFORE `core.start`). */
  start?: boolean;
}

export const G12_FOOTBALL: G12Spec = { sportKey: "football", variantKey: "11-a-side", entrantKind: "team", prefix: "g12fb" };
export const G12_ICEHOCKEY: G12Spec = { sportKey: "icehockey", variantKey: "iihf", entrantKind: "team", prefix: "g12ih" };
export const G12_BADMINTON: G12Spec = { sportKey: "badminton", variantKey: "bwf-3x15", entrantKind: "individual", prefix: "g12bd" };
export const G12_VOLLEYBALL: G12Spec = { sportKey: "volleyball", variantKey: "indoor", entrantKind: "team", prefix: "g12vb" };
export const G12_TENNIS: G12Spec = { sportKey: "tennis", variantKey: "tour", entrantKind: "individual", prefix: "g12tn", start: false };

export interface G12Rig extends Pick<SeamRig, "rig" | "ownerUserId" | "ownerRequest" | "sponsors"> {
  spec: G12Spec;
}

/** A fixture of the sport in a fresh Pro org, the sponsors (each created OFF the stream, then ticked), the dial on Busy, the match code
 *  minted. The page signs in as the rig's owner; every write goes through `ownerRequest`. */
export async function seedG12Rig(page: Page, spec: G12Spec, tiers: readonly SponsorTier[], label: string): Promise<G12Rig> {
  const rig = await seedUndoOverlayFixture(page, { sportKey: spec.sportKey, variantKey: spec.variantKey, entrantKind: spec.entrantKind, prefix: spec.prefix, start: spec.start });
  const [owner] = await withDb((sql) => sql<{ user_id: string }[]>`select user_id from org_members where org_id = ${rig.orgId} and role = 'owner' limit 1`);
  expect(owner, "premise: the rig's org has an owner").toBeTruthy();
  const sponsorsUrl = `/api/v1/orgs/${rig.orgId}/sponsors`;
  const sponsors: G12Rig["sponsors"] = [];
  for (const tier of tiers) {
    const name = `G12 ${label} ${tier} ${rig.fixtureId.slice(0, 6)}`;
    const made = await apiJson<{ id: string }>(page.request, sponsorsUrl, "POST", { name, tier });
    expect(made.status, `create ${name}: ${JSON.stringify(made.error)}`).toBe(201);
    const ticked = await apiJson<{ on_stream: boolean }>(page.request, `${sponsorsUrl}/${made.data!.id}`, "PATCH", { on_stream: true });
    expect(ticked.data?.on_stream, `tick ${name}`).toBe(true);
    sponsors.push({ id: made.data!.id, tier, name });
  }
  const dial = await apiJson(page.request, `/api/v1/orgs/${rig.orgId}/sponsor-stream-settings`, "PUT", { competitionId: null, enabled: true, frequency: "busy" });
  expect(dial.status, "the dial to Busy").toBe(200);
  const minted = await apiJson(page.request, `/api/v1/fixtures/${rig.fixtureId}/stream-code`, "POST");
  expect(minted.status, `the match code is minted: ${JSON.stringify(minted.error)}`).toBe(200);
  return { spec, rig, ownerUserId: owner!.user_id, ownerRequest: page.request, sponsors };
}

/** The OBS URL as the organiser copies it: the Stream panel's OBS tab link field (the BROWSER host's, signed key in the url). */
export async function obsUrlOf(page: Page, rig: OverlayRig): Promise<string> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(await fixturePath(page.request, rig.fixtureId));
  await expect(page.locator('[data-role="console-scoring"], [data-role="console-panel-bar"]').first(), "the fixture console rendered").toBeAttached({ timeout: 30_000 });
  const control = page.locator('[data-role="fixture-stream"]:visible, [data-role="fixture-stream-phone"]:visible');
  await expect(control, "the fixture page offers Stream").toHaveCount(1, { timeout: 30_000 });
  await control.click();
  await page.locator('[data-testid="stream-tab-obs"]').click();
  await expect(page.locator('[data-testid="stream-tab-obs"]')).toHaveAttribute("aria-selected", "true");
  const origin = new URL(page.url()).origin;
  const escaped = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const field = page.locator('[data-testid="stream-link"]');
  await expect(field, "the panel's link names this deployment's overlay route").toHaveValue(new RegExp(`^${escaped}/overlay/fixtures/${rig.fixtureId}\\?`), { timeout: 30_000 });
  const url = await field.inputValue();
  const parsed = new URL(url);
  expect(parsed.searchParams.get(OVERLAY_KEY_PARAM), "the OBS URL carries the fixture's signed key").toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(parsed.searchParams.get("host"), "premise: the OBS URL is the BROWSER host's, not the phone's").not.toBe("phone");
  return url;
}

export { phoneKeyOf, phoneOverlayPath };

// ---------------------------------------------------------------------------------------------------------------------
// THE SCORING.
// ---------------------------------------------------------------------------------------------------------------------
/** Take an event back exactly as the pad's Undo does: a `core.void` naming it. */
export async function voidEvent(request: APIRequestContext, fixtureId: string, eventId: string): Promise<void> {
  await sendEvent(request, fixtureId, "core.void", { event_id: eventId });
}

/** The pad's atomic Correct (R55): ONE request, `replaces_event_id` naming the event, the void and the replacement landing at tip+1 / tip+2
 *  in one transaction. Retries the optimistic-concurrency 409 like `sendEvent`. Answers the replacement's event id. */
export async function correctEvent(request: APIRequestContext, fixtureId: string, replaces: string, type: string, payload: unknown): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
    expect(state.status, `GET state before the Correct of ${type}`).toBe(200);
    const res = await apiJson<{ event_id: string }>(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", {
      expected_seq: state.data!.last_seq,
      type,
      payload,
      replaces_event_id: replaces,
    });
    if (res.status === 201) return res.data!.event_id;
    if (res.status === 409 && attempt < 3) continue;
    throw new Error(`Correct of ${type} -> ${res.status} ${JSON.stringify(res.error)}`);
  }
}

/** Send events until the newest ledger event opens a break of `kind`, reading the public overlay JSON's `recent[].derived.breaksOpened`
 *  (the DRIVER only: every assertion is on the page, the ledger and the engine fold). Answers the opener's event id, and how many were sent. */
export async function playUntilBreak(
  request: APIRequestContext,
  fixtureId: string,
  kind: string,
  next: () => Promise<string>,
  cap = 80,
): Promise<{ openerId: string; sent: number }> {
  for (let sent = 1; sent <= cap; sent++) {
    const id = await next();
    if ((await breaksOpenedByNewest(request, fixtureId)).includes(kind)) return { openerId: id, sent };
  }
  throw new Error(`premise: ${fixtureId} opened no "${kind}" break in ${cap} events`);
}

/** The break kinds the engine opened with the NEWEST event of the fixture's recent window, read from the public overlay wire (`recent[].derived.
 *  breaksOpened`: the rules' own declaration, the one every break card is raised from) - never from a game number or a score typed in a spec. */
export async function breaksOpenedByNewest(request: APIRequestContext, fixtureId: string): Promise<string[]> {
  const res = await apiJson<{ recent?: { seq: number; derived?: { breaksOpened?: { kind: string }[] } }[] }>(request, `/api/v1/public/fixtures/${fixtureId}/overlay`);
  return res.data?.recent?.at(-1)?.derived?.breaksOpened?.map((b) => b.kind) ?? [];
}
