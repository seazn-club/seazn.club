// W6 double elimination (app PR A) e2e kit: what `../w6-double-elim-app-a.spec.ts` and `../walkthrough/w6-double-elim-organiser.spec.ts` share.
// Nothing here is collected as a test (no `.spec.ts`), and nothing here asserts on the product: it builds states (REACHES), reads the product's
// own dictionaries, and hands over the reference's expected values.
//
// EXPECTED VALUES. The dead lines of a draw are the REFERENCE's (`packages/reference` `doubleElimDeadLines`, written from rulebook-W6-double-elim.md §5
// RB6-B1..B3 and E6 by a separate hand). `LB a.b` is the stored `ext_key` `lb-r{a-1}-i{b-1}` (plan, "The rules stated once"). A spec never types
// a dead-line set, a count of byes or a count of marks: it asks `deadOf(n)`.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type APIRequestContext } from "@playwright/test";
import { TAG, apiJson } from "../helpers";
import { doubleElimDeadLines } from "../../../../packages/reference/src/draw-dead-seats.ts";

const dictionary = (locale: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/dictionaries/${locale}/ui.json`, import.meta.url)), "utf8")) as Record<string, string>;
export const EN = dictionary("en");
export const ES = dictionary("es");

/** A dictionary sentence with its `{vars}` filled. A count picks the `.one` / `.other` plural form the way the app's English does. */
export function say(key: string, vars: Record<string, string | number> = {}, dict: Record<string, string> = EN): string {
  const template = dict[key] ?? (typeof vars.count === "number" ? dict[`${key}.${vars.count === 1 ? "one" : "other"}`] : undefined);
  expect(template, `the dictionary has no "${key}"`).toBeDefined();
  return template!.replace(/\{(\w+)\}/g, (whole, k: string) => (k in vars ? String(vars[k]) : whole));
}

export type Label = { key?: string; params?: { from?: string } } | null;
export type Fx = {
  id: string;
  stage_id: string;
  fixture_no: number;
  round_no: number;
  seq_in_round: number;
  ext_key: string | null;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  home_slot_label: Label;
  away_slot_label: Label;
  scheduled_at: string | null;
  court_id: string | null;
  status: string;
  outcome: unknown;
};
export type Ent = { id: string; display_name: string; seed: number | null; status: string };

/** The reference's dead lines for a field of n, `{ext_key -> dead seats (1 = a bye line, 2 = void)}`. */
export function deadOf(n: number): Map<string, number> {
  return new Map(doubleElimDeadLines(n).map((d) => [`lb-r${d.round - 1}-i${d.game - 1}`, d.dead as number]));
}
/** The frame (the next power of two) a field of n is drawn in. */
export const frameOf = (n: number): number => {
  let f = 2;
  while (f < n) f *= 2;
  return f;
};
/** How many `run-sheet-bye` rows a drawn field of n shows: the draw's own byes (frame - n, RB4-D2) plus every one-dead losers'-bracket line. */
export const byeRowsOf = (n: number): number => frameOf(n) - n + [...deadOf(n).values()].filter((v) => v === 1).length;
/** The draw mark (rulebook "the draw mark"): the bye key with `params.from === "draw"`. */
export const isMark = (l: Label): boolean => l?.key === "bracket.slot.bye" && l.params?.from === "draw";
export const marksOn = (f: Fx): number => (isMark(f.home_slot_label) ? 1 : 0) + (isMark(f.away_slot_label) ? 1 : 0);

/** A competition of its own (private, Pro org's shared test user). */
export async function newCompetition(request: APIRequestContext, name: string, visibility: "private" | "public" = "private"): Promise<{ id: string }> {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${name} ${TAG}`, visibility });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  return comp.data!;
}

/** A badminton division of `n` seeded individuals (seed i) holding one double-elimination stage; Generate / Start only when asked. */
export async function deDivision(
  request: APIRequestContext,
  competitionId: string,
  label: string,
  n: number,
  o: { generate?: boolean; start?: boolean; autoProgress?: boolean; stageConfig?: Record<string, unknown> } = {},
) {
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${competitionId}/divisions`, "POST", {
    name: label,
    sport_key: "badminton",
    variant_key: "bwf",
    config: {},
  });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const divisionId = div.data!.id;
  const names = Array.from({ length: n }, (_, i) => `${label} P${i + 1} ${TAG}`);
  if (n > 0) {
    const added = await apiJson(
      request,
      `/api/v1/divisions/${divisionId}/entrants`,
      "POST",
      names.map((display_name, i) => ({ kind: "individual", display_name, seed: i + 1 })),
    );
    expect(added.status, JSON.stringify(added.error)).toBe(201);
  }
  if (o.autoProgress) {
    const patched = await apiJson(request, `/api/v1/divisions/${divisionId}`, "PATCH", { auto_progress: true });
    expect(patched.status, JSON.stringify(patched.error)).toBeLessThan(300);
  }
  const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", {
    seq: 1,
    kind: "double_elim",
    name: label,
    // W6 app B Task 9: a new double elimination stores the reset ON; this kit's walkthroughs were written for the single match, so it says so unless a case asks.
    config: o.stageConfig ?? { bracketReset: false },
  });
  expect(stage.status, JSON.stringify(stage.error)).toBe(201);
  const stageId = stage.data!.id;
  if (o.generate !== false) {
    const gen = await apiJson(request, `/api/v1/stages/${stageId}/generate`, "POST");
    expect(gen.status, JSON.stringify(gen.error)).toBe(200);
  }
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
  const stageStatus = async () => {
    const all = await apiJson<{ id: string; status: string }[]>(request, `/api/v1/divisions/${divisionId}/stages`);
    return all.data?.find((s) => s.id === stageId)?.status;
  };
  /** The entrant seeded `seed` (the seeds the division was built with). */
  const seeded = async (seed: number) => {
    const e = (await entrants()).find((x) => x.seed === seed);
    expect(e, `premise: an entrant seeded ${seed}`).toBeDefined();
    return e!;
  };
  return { competitionId, divisionId, stageId, names, rows, entrants, stageStatus, seeded };
}

/** Add one individual (default: unseeded) through the entrants route. */
export async function addEntrant(request: APIRequestContext, divisionId: string, display_name: string, seed?: number) {
  return apiJson<{ id: string; late_entry?: { case?: string; fixture_id?: string; opponent_id?: string; reason?: string } }>(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    { kind: "individual", display_name, ...(seed === undefined ? {} : { seed }) },
  );
}

/** The scorer's events for a win (the home side's unless `home` is false), two games to love, through the real event route. */
export async function homeWins(request: APIRequestContext, fixtureId: string, home = true): Promise<void> {
  const games = home ? ([{ home: 21, away: 10 }, { home: 21, away: 12 }] as const) : ([{ home: 10, away: 21 }, { home: 12, away: 21 }] as const);
  for (const [type, payload] of [
    ["core.start", {}],
    ["badminton.game.summary", games[0]],
    ["badminton.game.summary", games[1]],
  ] as const) {
    const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
    const res = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: state.data!.last_seq, type, payload });
    expect(res.status, `${type}: ${JSON.stringify(res.error)}`).toBeLessThan(300);
  }
}

/** A line somebody can play now: scheduled with both seats filled. */
export const playable = (f: Fx): boolean => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null;

/** Play every playable line (the home side wins) until none is left. Returns how many were played. */
export async function playOut(request: APIRequestContext, rows: () => Promise<Fx[]>, onPlayed?: () => Promise<void>): Promise<number> {
  let played = 0;
  for (let pass = 0; pass < 40; pass++) {
    const next = (await rows()).find(playable);
    if (next === undefined) break;
    await homeWins(request, next.id);
    played++;
    await onPlayed?.();
  }
  return played;
}
