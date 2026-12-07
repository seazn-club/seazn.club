// The group 3 overlay SEAM kit (per-sport overlay group 3, H13): what `walkthrough/group3-overlay-seam.spec.ts` and the group 3 rows of
// `stream-overlay.spec.ts`'s UNDO_CASES share. NOT a spec. Sibling of `group12-seam-kit.ts` (the seed, the engine's fold, the scoring writers)
// and `overlay-seam-kit.ts` (the clock constants, the paired phone session, the assignment and airing readers), both reused; this file adds
// what only the "other" design (carrom, generic and chess = the engine's `boardgame`) needs:
//   1. THE PAGE'S RECORDER (`installG3Recorder`): one init script that keeps, on the page's own `performance.now()` clock and per frame and per DOM
//      mutation, what the "other" design has ON SCREEN - the box (header strip, both rows, every cell), the slab (by `data-seq`, with its word,
//      its line and its figure), the break card, the sponsor card, the toss card, the match screen (`ot-sc`) with its facts, the stale marker, the
//      title - and, for R41, every clock-shaped text (`\d+:\d{2}`) of the WHOLE on-air root, frame by frame. A pair that is never on screen
//      together is proven by a COUNT of frames observed (the positive pair beside it), never by a lucky sample.
//   2. THE EXPECTED BOX, read off the ENGINE's own summary (`foldSummary`'s `detail`): the games, the open game's points, the breaker, the
//      colour of home, the board - never typed and never read off the page under test.
//   3. THE SEEDS: a carrom / generic / chess fixture of any variant, the sponsors ticked, the dial on Busy, the match code minted.
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { ScoreSummary } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { apiJson, withDb } from "../helpers";
import { OVERLAY_BRIDGE_BUILD } from "../realtime-propagation-kit";
import { pairedPhoneSession, phoneOverlayPath } from "./overlay-seam-kit";
import { foldSummary, obsUrlOf, seedG12Rig, type G12Rig, type G12Spec } from "./group12-seam-kit";

export { foldSummary, seedG12Rig as seedG3Rig, obsUrlOf, phoneOverlayPath };
export { carromBoardKey } from "../../src/lib/overlay-moments";
export type { G12Rig as G3Rig, G12Spec as G3Spec };

/** The page loads, joins and mounts (the cricket seam's own allowance). */
export const LOAD_MS = 45_000;
export const EMPTY_JAR = { cookies: [], origins: [] };
/** The phone first (R53), then the browser host: the SAME proof twice. */
export const HOSTS = ["phone", "browser"] as const;
export type Host = (typeof HOSTS)[number];

// ---------------------------------------------------------------------------------------------------------------------
// THE SEEDS.
// ---------------------------------------------------------------------------------------------------------------------
/** Carrom under the ICF defaults: best of three, first to 25 (the division config is the variant's, never overridden here). */
export const G3_CARROM: G12Spec = { sportKey: "carrom", variantKey: "icf", entrantKind: "individual", prefix: "g3ca" };
/** Generic in `score` mode: a press adds points, a result is a score, a draw stands. */
export const G3_GENERIC: G12Spec = { sportKey: "generic", variantKey: "score", entrantKind: "team", prefix: "g3ge" };
/** Chess (the engine's `boardgame`), the rapid family; left UNSTARTED so the division's clock can be set before the first event freezes the cfg. */
export const G3_CHESS: G12Spec = { sportKey: "boardgame", variantKey: "rapid", entrantKind: "individual", prefix: "g3ch", start: false };

/** The natural breaks the engine's module DECLARES for a sport (undefined = none: the sport has no breaks to sponsor). */
export function declaredBreaks(sportKey: string): unknown {
  const sportModule = builtinModules.find((m) => m.key === sportKey);
  expect(sportModule, `premise: the engine registry holds ${sportKey}`).toBeTruthy();
  return sportModule!.naturalBreaks;
}

/** The cfg a fixture was SCORED under (`fixtures.config_snapshot`, V347), parsed by the engine's own schema. */
export async function scoredCfg<T = Record<string, unknown>>(fixtureId: string): Promise<T> {
  const [fx] = await withDb((sql) => sql<{ config_snapshot: unknown; sport_key: string }[]>`
    select f.config_snapshot, d.sport_key from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`);
  expect(fx?.config_snapshot, `premise: fixture ${fixtureId} holds the cfg it was scored under`).toBeTruthy();
  const sportModule = builtinModules.find((m) => m.key === fx!.sport_key);
  expect(sportModule, `premise: the engine registry holds ${fx!.sport_key}`).toBeTruthy();
  return sportModule!.configSchema.parse(fx!.config_snapshot) as T;
}

// ---------------------------------------------------------------------------------------------------------------------
// THE PAGE'S RECORDER.
// ---------------------------------------------------------------------------------------------------------------------
export interface G3Cell {
  kind: string | null;
  tone: string | null;
  value: string;
}
export interface G3Row {
  label: string;
  /** `data-mark`: `white` / `black` (the carrom coin, the chess tile), `tick` (the decided winner), or null. */
  mark: string | null;
  winner: boolean;
  cells: G3Cell[];
}
export interface G3Box {
  head: { label: string; timer: string | null; chip: string | null } | null;
  decided: boolean;
  rows: G3Row[];
}
export interface G3SceneCell {
  id: string;
  text: string;
}
export interface G3Record {
  frames: number;
  /** Frames (rAF) that held a break card, and a sponsor card - the POSITIVE pair of the co-presence counts. */
  breakCardFrames: number;
  sponsorCardFrames: number;
  coPresentFrames: number;
  coPresentMutations: number;
  /** Frames that had an `ovl-root` with text at all, and the frames among them that held a clock-shaped text (R41's count: `clockFrames`). */
  rootFrames: number;
  clockFrames: number;
  /** The root's on-air id and phase, a new entry each time either changes (`""` = nothing on air). */
  onair: { t: number; id: string; phase: string }[];
  breakCard: { t: number; present: boolean; kind: string | null; phase: string | null; seq: string | null; title: string | null }[];
  slab: { t: number; present: boolean; kind: string | null; seq: string | null; phase: string | null; word: string | null; time: string | null; side: string | null; score: string | null }[];
  sponsor: { t: number; present: boolean; style: string | null; tier: string | null; phase: string | null; name: string | null }[];
  box: ({ t: number } & G3Box)[];
  toss: { t: number; present: boolean; side: string | null; phase: string | null; text: string | null }[];
  /** The match screen (`ot-sc`): its card, its scene, its headline and its facts; `card` null = no screen. */
  scene: { t: number; card: string | null; scene: string | null; headline: string | null; cells: G3SceneCell[] }[];
  stale: { t: number; present: boolean }[];
  /** The clock-shaped texts of the whole root, a new entry each time the list changes. */
  clock: { t: number; texts: string[] }[];
  titles: { t: number; title: string }[];
  transport: string | null;
}

/** The in-page recorder. Serialised by `addInitScript`: self-contained, runs before any of the app's code. */
export function installG3Recorder(): void {
  const rec: G3Record = {
    frames: 0, breakCardFrames: 0, sponsorCardFrames: 0, coPresentFrames: 0, coPresentMutations: 0, rootFrames: 0, clockFrames: 0,
    onair: [], breakCard: [], slab: [], sponsor: [], box: [], toss: [], scene: [], stale: [], clock: [], titles: [], transport: null,
  };
  (window as unknown as { __g3: G3Record }).__g3 = rec;
  const q = (sel: string): Element | null => document.querySelector(sel);
  const txt = (sel: string): string | null => {
    const el = q(sel);
    return el === null ? null : (el.textContent ?? "").trim();
  };
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const note = () => {
    const t = performance.now();
    const root = q('[data-testid="ovl-root"]');
    if (root !== null) rec.transport = root.getAttribute("data-transport");
    const id = root?.getAttribute("data-onair") ?? "";
    const phase = root?.getAttribute("data-onair-phase") ?? "";
    const lastAir = rec.onair.at(-1);
    if (lastAir === undefined || lastAir.id !== id || lastAir.phase !== phase) rec.onair.push({ t, id, phase });

    const bc = q('[data-testid="ovl-break-card"]');
    const b = { present: bc !== null, kind: bc?.getAttribute("data-kind") ?? null, phase: bc?.getAttribute("data-phase") ?? null, seq: bc?.getAttribute("data-seq") ?? null, title: txt('[data-testid="ovl-break-title"]') };
    const lb = rec.breakCard.at(-1);
    if (lb === undefined || !same({ ...lb, t: 0 }, { t: 0, ...b })) rec.breakCard.push({ t, ...b });

    const sl = q('[data-testid="overlay-moment"]');
    const s = {
      present: sl !== null,
      kind: sl?.getAttribute("data-kind") ?? null,
      seq: sl?.getAttribute("data-seq") ?? null,
      phase: sl?.getAttribute("data-phase") ?? null,
      word: txt('[data-testid="overlay-moment-word"]'),
      time: txt('[data-testid="overlay-moment-time"]'),
      side: txt('[data-testid="overlay-moment-side"]'),
      score: txt('[data-testid="overlay-moment-score"]'),
    };
    const ls = rec.slab.at(-1);
    if (ls === undefined || !same({ ...ls, t: 0 }, { t: 0, ...s })) rec.slab.push({ t, ...s });

    const card = q('[data-testid="ovl-sponsor-card"]');
    const sp = { present: card !== null, style: card?.getAttribute("data-style") ?? null, tier: card?.getAttribute("data-tier") ?? null, phase: card?.getAttribute("data-phase") ?? null, name: txt('[data-testid="ovl-sponsor-name"]') };
    const lsp = rec.sponsor.at(-1);
    if (lsp === undefined || !same({ ...lsp, t: 0 }, { t: 0, ...sp })) rec.sponsor.push({ t, ...sp });

    const boxEl = q('[data-testid="ot-box"]');
    let box: G3Box | null = null;
    if (boxEl !== null) {
      const head = q('[data-testid="ot-head"]');
      const rows = ["ovl-side-home", "ovl-side-away"].map((tid, side) => {
        const row = q(`[data-testid="${tid}"]`);
        const cells = row === null ? [] : [...row.querySelectorAll('[data-testid^="ot-cell-"]')].map((c) => ({ kind: c.getAttribute("data-kind"), tone: c.getAttribute("data-tone"), value: (c.textContent ?? "").trim() }));
        return {
          label: txt(`[data-testid="ot-label-${side}"]`) ?? "",
          mark: q(`[data-testid="ot-mark-${side}"]`)?.getAttribute("data-mark") ?? null,
          winner: row?.getAttribute("data-winner") === "true",
          cells,
        };
      });
      box = {
        head: head === null ? null : { label: txt('[data-testid="ot-head-label"]') ?? "", timer: txt('[data-testid="ot-head-timer"]'), chip: txt('[data-testid="ot-head-chip"]') },
        decided: boxEl.getAttribute("data-decided") === "true",
        rows,
      };
    }
    const lbx = rec.box.at(-1);
    if (box !== null && (lbx === undefined || !same({ ...lbx, t: 0 }, { t: 0, ...box }))) rec.box.push({ t, ...box });

    const toss = q('[data-testid="ovl-toss-card"]');
    const tt = { present: toss !== null, side: toss?.getAttribute("data-side") ?? null, phase: toss?.getAttribute("data-phase") ?? null, text: txt('[data-testid="ot-toss-text"]') };
    const lt = rec.toss.at(-1);
    if (lt === undefined || !same({ ...lt, t: 0 }, { t: 0, ...tt })) rec.toss.push({ t, ...tt });

    const sc = q('[data-testid="ot-sc"]');
    const scene = {
      card: sc?.getAttribute("data-scene-card") ?? null,
      scene: sc?.getAttribute("data-scene") ?? null,
      headline: txt('[data-testid="ot-sc-headline"]'),
      cells: sc === null ? [] : [...sc.querySelectorAll('[data-testid="ot-sc-cell"]')].map((c) => ({ id: c.getAttribute("data-cell") ?? "", text: (c.textContent ?? "").trim() })),
    };
    const lsc = rec.scene.at(-1);
    if (lsc === undefined || !same({ ...lsc, t: 0 }, { t: 0, ...scene })) rec.scene.push({ t, ...scene });

    const stale = q('[data-testid="ovl-stale"]') !== null;
    if (rec.stale.at(-1)?.present !== stale) rec.stale.push({ t, present: stale });

    // R41: every clock-shaped text of the WHOLE on-air root (box, slabs, tag, lockup, cards, scenes), the way the vitest scan reads markup.
    const rootText = root === null ? null : (root.textContent ?? "");
    const clocks = rootText === null ? [] : (rootText.match(/\d+:\d{2}/g) ?? []);
    if (!same(rec.clock.at(-1)?.texts ?? [], clocks) || rec.clock.length === 0) rec.clock.push({ t, texts: clocks });

    const title = document.title;
    if (title !== "" && rec.titles.at(-1)?.title !== title) rec.titles.push({ t, title });
    return { breakCard: bc !== null, sponsorCard: card !== null, rootText: rootText !== null && rootText.trim() !== "", clocks: clocks.length };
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
    if (seen.rootText) rec.rootFrames++;
    if (seen.clocks > 0) rec.clockFrames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  note();
}

export const pullG3 = (page: Page): Promise<G3Record> => page.evaluate(() => (window as unknown as { __g3: G3Record }).__g3);

/** Poll the recorder until `pick` answers a value; answers it. */
export async function waitG3<T>(page: Page, pick: (r: G3Record) => T | null | undefined | false, message: string, timeout: number): Promise<T> {
  await expect.poll(async () => (pick(await pullG3(page)) ? "found" : "pending"), { message, timeout, intervals: [50] }).toBe("found");
  return pick(await pullG3(page)) as T;
}

/** The newest box the page drew. */
export function lastBox(rec: G3Record): G3Box {
  const box = rec.box.at(-1);
  expect(box, "premise: the recorder saw the box").toBeTruthy();
  return box!;
}

/** The slab entries of one seq, in order. */
export const slabEntries = (rec: Pick<G3Record, "slab">, seq: string): G3Record["slab"] => rec.slab.filter((e) => e.present && e.seq === seq);

/** The `hold`-phase spells of the slab with `data-seq` seq, oldest first, each as its length in page ms (the entry that began it to the next
 *  entry). A slab pulled in hold and later aired again is TWO spells; a slab that never held is none. The last spell of a slab still holding
 *  at the recorder's newest entry is measured to that entry. */
export function holdSpellMs(rec: Pick<G3Record, "slab">, seq: string): number[] {
  const spells: number[] = [];
  let started: number | null = null;
  rec.slab.forEach((e, i) => {
    const holding = e.present && e.seq === seq && e.phase === "hold";
    if (holding && started === null) started = e.t;
    if (!holding && started !== null) {
      spells.push(e.t - started);
      started = null;
    }
    if (holding && i === rec.slab.length - 1 && started !== null) spells.push(e.t - started);
  });
  return spells;
}

/** The dictionary word with its `{slot}`s filled: the English public dictionary (the specs' pages are read in English: the org's default locale). */
export function filled(template: string, slots: Record<string, string | number>): string {
  return Object.entries(slots).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), template);
}

// ---------------------------------------------------------------------------------------------------------------------
// THE EXPECTED BOX, off the engine's own summary.
// ---------------------------------------------------------------------------------------------------------------------
interface CarromDetail {
  games: { score: { home: number; away: number }; winner: string | null; boards: { winner: string; points: number; queenScored: boolean }[] }[];
  breaker?: string;
}

/** What carrom's box must read for the engine's summary: the finished games' points per side, the open game's points (null when none is
 *  open or the match is decided), the board the open game is on, and the coin each side holds (`white` on the breaker, `black` on the other). */
export function carromBoxOf(summary: ScoreSummary, home: string, away: string, decided: boolean): {
  finished: { home: number; away: number; winner: "home" | "away" | "draw" }[];
  open: { home: number; away: number; board: number } | null;
  coins: [string | null, string | null];
  game: number;
} {
  const detail = (summary.detail ?? {}) as unknown as CarromDetail;
  const games = detail.games ?? [];
  const sideOf = (id: string | null): "home" | "away" | "draw" => (id === home ? "home" : id === away ? "away" : "draw");
  const finished = games.filter((g) => g.winner !== null).map((g) => ({ home: g.score.home, away: g.score.away, winner: sideOf(g.winner) }));
  const openGame = games.find((g) => g.winner === null) ?? null;
  const open = decided ? null : { home: openGame?.score.home ?? 0, away: openGame?.score.away ?? 0, board: (openGame?.boards.length ?? 0) + 1 };
  const coins: [string | null, string | null] =
    decided || detail.breaker === undefined ? [null, null] : detail.breaker === home ? ["white", "black"] : ["black", "white"];
  return { finished, open, coins, game: finished.length + 1 };
}

/** The ledger seq of every event of a type, in order (the page's slabs name the event by its seq). */
export async function seqsOfType(fixtureId: string, type: string): Promise<number[]> {
  const rows = await withDb((sql) => sql<{ seq: number | string }[]>`select seq from score_events where fixture_id = ${fixtureId} and type = ${type} order by seq`);
  return rows.map((r) => Number(r.seq));
}

/** The ids of a fixture's two entrants, home first. */
export async function entrantsOf(fixtureId: string): Promise<{ home: string; away: string }> {
  const [fx] = await withDb((sql) => sql<{ home: string; away: string }[]>`select home_entrant_id as home, away_entrant_id as away from fixtures where id = ${fixtureId}`);
  expect(fx?.home && fx?.away, "premise: both entrants are seated").toBeTruthy();
  return fx!;
}

// ---------------------------------------------------------------------------------------------------------------------
// THE HOSTS.
// ---------------------------------------------------------------------------------------------------------------------
export interface G3HostPage {
  ctx: BrowserContext;
  page: Page;
  /** The paired session to end (the phone's), else null. */
  sid: string | null;
}

/** An anonymous 1920x1080 browser on the host's overlay URL, the recorder installed BEFORE any app code, the page joined to its channel (on CI's
 *  bridge build it MUST: there is no poll to fall back on). The page is opened BEFORE the first event is scored. `host` phone = a paired
 *  passthrough session's key (R53: the phone draws every stream); browser = the OBS tab's signed key. */
export async function openG3Host(
  browser: Browser,
  ownerPage: Page,
  seed: Pick<G12Rig, "rig" | "ownerUserId">,
  host: Host,
  label: string,
  designTestId = "ovl-design-other",
): Promise<G3HostPage> {
  let url: string;
  let sid: string | null = null;
  if (host === "phone") {
    const session = await pairedPhoneSession(ownerPage, seed);
    sid = session.sid;
    url = phoneOverlayPath(seed.rig.fixtureId, session.key);
  } else {
    url = await obsUrlOf(ownerPage, seed.rig);
  }
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, storageState: EMPTY_JAR });
  const page = await ctx.newPage();
  await page.addInitScript(installG3Recorder);
  const opened = await page.goto(url, { waitUntil: "domcontentloaded", timeout: LOAD_MS });
  expect(opened?.status(), `${label}: the door opens the page`).toBe(200);
  await expect(page.getByTestId("ovl-root"), `${label}: the page drew`).toHaveCount(1, { timeout: LOAD_MS });
  await expect(page.getByTestId(designTestId), `${label}: the page draws the sport's own design (${designTestId})`).toHaveCount(1, { timeout: LOAD_MS });
  const until = Date.now() + LOAD_MS;
  let transport: string | null = null;
  while (Date.now() < until) {
    transport = await page.getByTestId("ovl-root").getAttribute("data-transport");
    if (transport === "realtime" || transport === "bridge") break;
    await page.waitForTimeout(250);
  }
  if (transport !== "realtime" && transport !== "bridge") {
    expect(OVERLAY_BRIDGE_BUILD, `${label}: the page never joined a channel (data-transport ${transport}); a bridge build must`).toBe(false);
    test.info().annotations.push({ type: "realtime-unavailable", description: `${label}: data-transport ${transport}` });
    test.skip(true, `${label}: no realtime channel on the page (declared above): an event could never reach it`);
  }
  expect((await pullG3(page)).frames, `${label}: anti-vacuity - the recorder is running before the first event`).toBeGreaterThan(0);
  return { ctx, page, sid };
}

// ---------------------------------------------------------------------------------------------------------------------
// THE ROSTER (the real pad's breaker chip needs people on the lineup).
// ---------------------------------------------------------------------------------------------------------------------
/** The people each entrant was created with, `person_id` and the name the pad's chip reads. */
export async function membersOf(entrantId: string): Promise<{ personId: string; fullName: string }[]> {
  const rows = await withDb((sql) => sql<{ person_id: string; full_name: string }[]>`
    select p.id as person_id, p.full_name from entrant_members em join persons p on p.id = em.person_id where em.entrant_id = ${entrantId} order by em.person_id`);
  return rows.map((r) => ({ personId: r.person_id, fullName: r.full_name }));
}

/** Seat each side's people on the fixture's lineup (`seedUndoOverlayFixture` skips lineups; the pad's `breaker` chip is offered per lineup
 *  person, so a rosterless fixture has no dock to prove). Answers the people per side. */
export async function seatLineups(request: import("@playwright/test").APIRequestContext, fixtureId: string): Promise<{ home: { personId: string; fullName: string }[]; away: { personId: string; fullName: string }[] }> {
  const { home, away } = await entrantsOf(fixtureId);
  const seated = { home: await membersOf(home), away: await membersOf(away) };
  for (const [entrantId, people] of [[home, seated.home], [away, seated.away]] as const) {
    expect(people.length, `premise: entrant ${entrantId} was created with a person`).toBeGreaterThan(0);
    const res = await apiJson(request, `/api/v1/fixtures/${fixtureId}/lineups/${entrantId}`, "PUT", {
      slots: people.map((p, i) => ({ person_id: p.personId, slot: "starting", order_no: i + 1, roles: [] })),
    });
    expect(res.status, `lineup for ${entrantId}: ${JSON.stringify(res.error)}`).toBeLessThan(300);
  }
  return seated;
}

/** An entrant's display name (the page abbreviates an individual's to an initial: the spec derives the initial from THIS). */
export async function displayNameOf(entrantId: string): Promise<string> {
  const [row] = await withDb((sql) => sql<{ display_name: string }[]>`select display_name from entrants where id = ${entrantId}`);
  expect(row?.display_name, `premise: entrant ${entrantId} has a display name`).toBeTruthy();
  return row!.display_name;
}
