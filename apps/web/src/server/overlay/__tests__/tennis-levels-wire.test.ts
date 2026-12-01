// Per-sport overlay T5b (R18, F13), DB-gated. A CHARACTERISATION pin: tennis's live points and server are ALREADY on the
// overlay wire, in `summary.detail` (`game`, `gameKind`, `serving`: the nested kernel's own summary, which the overlay
// passes through whole), so T5b adds no field for them, only the readers. This pins that they arrive, and that the shared
// readers read them off the overlay payload: `scoreLevels` for the points, `serveOf` (via `servingSide`) for the server.
//
// Five states, one per branch the readers take: a standard game, deuce, advantage, a set tie-break, a match tie-break.
// Every write goes through `scoreEvent`; every expected value is the engine's own `summary()` of the ledger the DB holds,
// and each state's premise is read off the engine's folded `points` (never a typed score line).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

vi.mock("next/cache", () => {
  const cache = new Map<string, string>();
  return {
    unstable_cache:
      (fn: (...args: unknown[]) => Promise<unknown>, keyParts: readonly string[]) =>
      async (...args: unknown[]) => {
        const key = JSON.stringify(keyParts);
        if (!cache.has(key)) cache.set(key, JSON.stringify(await fn(...args)));
        return JSON.parse(cache.get(key)!) as unknown;
      },
    revalidateTag: vi.fn(),
    revalidatePath: vi.fn(),
  };
});

import { foldMatch } from "@seazn/engine/core";
import { tennis } from "@seazn/engine/sports/tennis";
import { sql } from "@/lib/db";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadFoldInputs } from "@/server/engine-db/fold";
import { scoreLevels } from "@/lib/score/levels";
import { serveOf } from "@/lib/overlay-serve";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { scoreEvent } from "@/server/usecases/scoring";
import { loadOverlayLiveData } from "../load";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** Short sets (games to 4, a tie-break at 4–4, the engine's own `short-sets` variant) and a match tie-break for the final
 *  set (the `doubles-noad-mtb10` variant's `finalSet`), with AD scoring kept so deuce and advantage are reachable. */
const CFG = { ...(tennis.variants["short-sets"] as object), finalSet: (tennis.variants["doubles-noad-mtb10"] as { finalSet: unknown }).finalSet };

interface Rig { auth: AuthCtx; fixtureId: string; home: string; away: string }

async function seedTennis(): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Levels Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, { name: "Open", sport_key: "tennis", variant_key: "short-sets", config: CFG } as never);
  await createEntrants(auth, division.id, [
    { kind: "individual", display_name: "Harbour", seed: 1, members: [] },
    { kind: "individual", display_name: "Ridge", seed: 2, members: [] },
  ] as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string; away_entrant_id: string };
  await startDivision(auth, division.id);
  return { auth, fixtureId: fx.id, home: fx.home_entrant_id, away: fx.away_entrant_id };
}

const tipOf = async (r: Rig) =>
  (await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${r.fixtureId}`)[0]!.s;
const write = async (r: Rig, type: string, payload: unknown) =>
  scoreEvent(r.auth, r.fixtureId, { expected_seq: await tipOf(r), type, payload } as never);
/** Points by side letter: "HHA" is home, home, away. */
async function points(r: Rig, script: string): Promise<void> {
  for (const c of script) await write(r, "tennis.point", { by: c === "H" ? r.home : r.away });
}

interface Points { kind: string; home: number; away: number; advantage?: string | null }
/** The engine's summary and folded points for the ledger the DB holds. */
async function engineAt(r: Rig): Promise<{ detail: { game: string; gameKind: string; serving: string | null }; points: Points }> {
  const inputs = await sql.begin((tx) => loadFoldInputs(tx, r.fixtureId));
  if (inputs === null) throw new Error("premise: the fixture folds");
  const state = foldMatch(tennis, tennis.configSchema.parse(inputs.cfg), inputs.lineups, inputs.envelopes);
  const summary = tennis.summary(state) as { detail: { game: string; gameKind: string; serving: string | null } };
  return { detail: summary.detail, points: (state as unknown as { points: Points }).points };
}

/** The live level `scoreLevels` reads, spelled back the way the engine spells its `game` line for that kind. */
function spelled(levels: NonNullable<ReturnType<typeof scoreLevels>>): string {
  const live = levels.live!;
  const pair = live.sides.join("–");
  return live.kind === "tiebreak" ? `TB ${pair}` : live.kind === "matchTiebreak" ? `MTB ${pair}` : pair;
}

describe.skipIf(!HAS_DB)("tennis's points and server ride the overlay wire (F13)", () => {
  it("at five states — standard, deuce, advantage, set tie-break, match tie-break — the payload's detail is the engine's summary, read by the shared readers", async () => {
    const r = await seedTennis();
    await write(r, "core.start", {});
    const states: [label: string, script: string, premise: (p: Points) => boolean][] = [
      // Game 1: H H A → 30–15.
      ["a standard game", "HHA", (p) => p.kind === "standard" && p.home !== p.away],
      // A H A → 40–40.
      ["deuce", "AHA", (p) => p.kind === "standard" && p.home === 3 && p.away === 3 && !p.advantage],
      // H → advantage home.
      ["advantage", "H", (p) => p.kind === "standard" && p.advantage === "home"],
      // H takes game 1 (1–0); then A, H, A, H, A, H, A to love: 4–4, the tie-break at 4 (short sets). Then H H H A A.
      ["a set tie-break", "H" + ["A", "H", "A", "H", "A", "H", "A"].map((s) => s.repeat(4)).join("") + "HHHAA", (p) => p.kind === "tiebreak"],
      // H H takes the tie-break 5–2 (set 1 home); A wins set 2 4–0 to love; one set all, the match tie-break: H×5, A×3.
      ["a match tie-break", "HH" + "AAAA".repeat(4) + "HHHHHAAA", (p) => p.kind === "matchTiebreak"],
    ];
    let checked = 0;
    const kinds = new Set<string>();
    for (const [label, script, premise] of states) {
      await points(r, script);
      const engine = await engineAt(r);
      expect(premise(engine.points), `premise (${label}): ${JSON.stringify(engine.points)}`).toBe(true);
      for (const relay of [false, true]) {
        const door = relay ? "relay" : "public";
        const d: OverlayLiveData = await loadOverlayLiveData(r.fixtureId, relay ? { relay: true } : {});
        const detail = d.summary?.detail as { game?: unknown; gameKind?: unknown; serving?: unknown } | undefined;
        expect(detail?.game, `${label} (${door}): game`).toBe(engine.detail.game);
        expect(detail?.gameKind, `${label} (${door}): gameKind`).toBe(engine.detail.gameKind);
        expect(detail?.serving, `${label} (${door}): serving`).toBe(engine.detail.serving);
        const levels = scoreLevels(d.summary);
        expect(levels, `${label} (${door}): scoreLevels reads the payload`).not.toBeNull();
        expect(spelled(levels!), `${label} (${door}): the live level`).toBe(engine.detail.game);
        expect(engine.detail.serving, `premise (${label}): the engine names the server`).toMatch(/^(home|away)$/);
        expect(serveOf(d), `${label} (${door}): the server, through the one reader`).toEqual({ side: engine.detail.serving });
        expect("serve" in d, `${label} (${door}): tennis ships no second field`).toBe(false);
      }
      kinds.add(engine.detail.gameKind);
      checked++;
    }
    expect(checked, "states").toBe(states.length);
    expect([...kinds].sort(), "every game kind reached").toEqual(["matchTiebreak", "standard", "tiebreak"]);
  }, 240_000);
});
