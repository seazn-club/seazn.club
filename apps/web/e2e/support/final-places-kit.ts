// Final places (Option A, owner 2026-12-02) e2e kit: what `../final-places.spec.ts` and the final-places describe in `../mobile/w6-double-elim.spec.ts` share.
// Nothing here is collected as a test (no `.spec.ts`), and nothing here asserts on the product's card: it builds states over the real v1 API (REACHES),
// reads the product's own dictionaries, and hands over the REFERENCE's expected places.
//
// EXPECTED VALUES. A double elimination's places are the reference's `placesRB6` (written from rulebook-W6-double-elim.md section 10 by a separate hand) over
// the exits read off the STORED lines (who lost which losers'-bracket line); a single knockout's are read off the stored final, semi-finals and play-off.
// The chip WORDS are the public dictionary's (`division.finalPlaces.shared`) around an English ordinal written here, independently of `table.ordinal.*`.
// Never the product's own card, table or API rows.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type APIRequestContext } from "@playwright/test";
import { TAG, apiJson, divisionPath } from "../helpers";
import { placesRB6 } from "../../../../packages/reference/src/families/bracket-finish.ts";
import { deDivision, homeWins, newCompetition, playable, playOut, say, type Ent, type Fx } from "./w6-double-elim-kit";

export { deDivision, homeWins, newCompetition, playable, playOut, say, type Ent, type Fx };

const publicDict = JSON.parse(readFileSync(fileURLToPath(new URL("../../src/dictionaries/en/public.json", import.meta.url)), "utf8")) as Record<string, string>;

/** A sentence of the PUBLIC dictionary (the live page's words) with its `{vars}` filled. */
export function sayPublic(key: string, vars: Record<string, string | number> = {}): string {
  const template = publicDict[key];
  expect(template, `the public dictionary has no "${key}"`).toBeDefined();
  return template!.replace(/\{(\w+)\}/g, (whole, k: string) => (k in vars ? String(vars[k]) : whole));
}

/** The English ordinal, independent of `table.ordinal.*`. */
export function ordinalEn(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${suffix}`;
}
/** The chip over a place: "5th", or "5th, shared" where somebody else holds it too. */
export const chipWord = (rank: number, shared: boolean): string => (shared ? sayPublic("division.finalPlaces.shared", { place: ordinalEn(rank) }) : ordinalEn(rank));

type Outcome = { kind?: string; winner?: string; loser?: string | null } | null;
const outcomeOf = (l: Fx): Outcome => l.outcome as Outcome;

/** The rulebook's places for a double elimination (champion / vacant title) from the stored lines; `only` limits it to the entrants given. */
export function rulebookDoubleElim(lines: readonly Fx[]): Map<string, number> {
  const settled = lines.filter((l) => outcomeOf(l) !== null);
  const exits = settled
    .filter((l) => /^lb-r\d+-i\d+$/.test(l.ext_key ?? "") && outcomeOf(l)!.kind !== "double_walkover" && typeof outcomeOf(l)!.loser === "string")
    .map((l) => ({ entrantId: outcomeOf(l)!.loser as string, lbRound: Number(/^lb-r(\d+)-/.exec(l.ext_key!)![1]) + 1 }));
  const reset = settled.find((l) => l.ext_key === "gf-reset");
  const gf = settled.find((l) => l.ext_key === "gf");
  expect(gf, "premise: the grand final is settled").toBeDefined();
  const deciding = reset !== undefined ? reset : gf!;
  if (outcomeOf(deciding)!.kind === "double_walkover") {
    const finalists = [deciding.home_entrant_id!, deciding.away_entrant_id!] as [string, string];
    return new Map(placesRB6({ title: { kind: "vacant", finalists }, exits: [...exits, ...finalists.map((entrantId) => ({ entrantId, lbRound: "deciding" as const }))] }));
  }
  const o = outcomeOf(deciding)!;
  const title = { kind: "champion" as const, champion: o.winner!, runnerUp: typeof o.loser === "string" ? o.loser : null };
  const finalists = [title.champion, ...(title.runnerUp === null ? [] : [title.runnerUp])];
  return new Map(placesRB6({ title, exits: [...exits, ...finalists.map((entrantId) => ({ entrantId, lbRound: "deciding" as const }))] }));
}

/** A single knockout's places 1..4 from the stored lines: the final is the last-round line the champion won (the champion lost nothing), the semi-finals are
 *  the round before, and a third-place match is the other line of the last round. Seed-ordered places below the semi-finals are not the card's. */
export function rulebookKnockout(lines: readonly Fx[]): Map<string, number> {
  const decided = lines.filter((l) => outcomeOf(l)?.winner !== undefined);
  const lost = new Set(decided.map((l) => outcomeOf(l)!.loser).filter((x): x is string => typeof x === "string"));
  const champion = decided.map((l) => outcomeOf(l)!.winner!).find((id) => !lost.has(id));
  expect(champion, "premise: exactly one entrant has not lost").toBeDefined();
  const lastRound = Math.max(...decided.map((l) => l.round_no));
  const last = decided.filter((l) => l.round_no === lastRound);
  const final = last.find((l) => outcomeOf(l)!.winner === champion)!;
  const places = new Map<string, number>([
    [champion!, 1],
    [outcomeOf(final)!.loser as string, 2],
  ]);
  const playOff = last.find((l) => l !== final);
  if (playOff !== undefined) {
    places.set(outcomeOf(playOff)!.winner!, 3);
    places.set(outcomeOf(playOff)!.loser as string, 4);
  } else {
    for (const l of decided.filter((x) => x.round_no === lastRound - 1)) places.set(outcomeOf(l)!.loser as string, 3);
  }
  return places;
}

/** The groups the card should show for `places`: ascending rank, the shared flag where more than one holds it, the names in the order of `nameOf`. */
export function expectedChips(places: ReadonlyMap<string, number>, cut = Infinity): string[] {
  const ranks = [...new Set([...places.values()].filter((p) => p <= cut))].sort((a, b) => a - b);
  return ranks.map((rank) => chipWord(rank, [...places.values()].filter((p) => p === rank).length > 1));
}

/** A badminton division of `n` seeded individuals holding ONE single knockout; Generate / Start only when asked. */
export async function knockoutDivision(
  request: APIRequestContext,
  competitionId: string,
  label: string,
  n: number,
  o: { start?: boolean; thirdPlace?: boolean } = {},
) {
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${competitionId}/divisions`, "POST", { name: label, sport_key: "badminton", variant_key: "bwf", config: {} });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const divisionId = div.data!.id;
  const added = await apiJson(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    Array.from({ length: n }, (_, i) => ({ kind: "individual", display_name: `${label} P${i + 1} ${TAG}`, seed: i + 1 })),
  );
  expect(added.status, JSON.stringify(added.error)).toBe(201);
  const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", {
    seq: 1,
    kind: "knockout",
    name: label,
    config: { thirdPlace: o.thirdPlace === true },
  });
  expect(stage.status, JSON.stringify(stage.error)).toBe(201);
  const stageId = stage.data!.id;
  const gen = await apiJson(request, `/api/v1/stages/${stageId}/generate`, "POST");
  expect(gen.status, JSON.stringify(gen.error)).toBe(200);
  if (o.start) {
    const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
    expect(started.status, JSON.stringify(started.error)).toBe(200);
  }
  const rows = async () => {
    const all = await apiJson<Fx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`);
    expect(all.status, JSON.stringify(all.error)).toBe(200);
    return (all.data ?? []).filter((f) => f.stage_id === stageId);
  };
  const entrants = async () => {
    const all = await apiJson<Ent[]>(request, `/api/v1/divisions/${divisionId}/entrants`);
    expect(all.status, JSON.stringify(all.error)).toBe(200);
    return all.data ?? [];
  };
  return { competitionId, divisionId, stageId, rows, entrants };
}

/** Play playable lines (the home side wins) until `stop(rows)` says the state is reached, or none is left. Returns how many were played. */
export async function playUntil(request: APIRequestContext, rows: () => Promise<Fx[]>, stop: (all: Fx[]) => boolean): Promise<number> {
  let played = 0;
  for (let pass = 0; pass < 40; pass++) {
    const all = await rows();
    if (stop(all)) return played;
    const next = all.find(playable);
    if (next === undefined) return played;
    await homeWins(request, next.id);
    played++;
  }
  throw new Error("the bracket did not reach the state in 40 lines");
}

/** Complete the stage through the real door. */
export async function completeStage(request: APIRequestContext, stageId: string): Promise<void> {
  const done = await apiJson<{ completed: boolean }>(request, `/api/v1/stages/${stageId}/complete`, "POST");
  expect([done.status, done.data?.completed], JSON.stringify(done.error)).toEqual([200, true]);
}

/** The org, competition and division slugs of a division, and its public path. */
export async function slugsOf(request: APIRequestContext, divisionId: string) {
  const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(await divisionPath(request, divisionId))!;
  return { orgSlug, compSlug, divSlug, live: `/live/${orgSlug}/${compSlug}/${divSlug}` };
}
