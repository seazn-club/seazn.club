// Shared seed for the exact-times board specs (desktop `board-exact-times.spec.ts` and the phone case in `mobile/organiser-console.spec.ts`).
// Not a spec (no `.spec.ts` suffix), so no project selects it.
import { expect, type APIRequestContext } from "@playwright/test";
import { TAG, apiJson, seedVenueWithCourts, scoreFixture } from "./helpers";

export const DAY = "2030-06-01";

/** The ISO instant at which the wall clock in `tz` reads `day` `hhmm`. A short fixpoint over `Intl`, so a spec never assumes the
 *  organisation's zone is UTC (the board reads every time on the organisation's clock). */
export function instantAt(day: string, hhmm: string, tz: string): string {
  const want = Date.parse(`${day}T${hhmm}:00Z`);
  const wall = (ms: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
        .formatToParts(new Date(ms))
        .map((x) => [x.type, x.value]),
    );
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  };
  let t = want;
  for (let i = 0; i < 3; i++) t -= wall(t) - want;
  return new Date(t).toISOString();
}

export interface ExactTimesBoard {
  divisionId: string;
  /** The organisation's zone (the board's clock). */
  tz: string;
  /** Round 1, court A, 09:20. */
  m0920: string;
  /** Round 1, court B, 09:07. */
  m0907: string;
  /** Round 2, court A, 09:40: overlaps `m0920` once the length is 30 minutes. */
  m0940: string;
  /** Round 2, court B, 10:15 (locked when `full`). */
  m1015: string;
  /** Round 3, court B, 11:20. */
  m1120: string;
  courtA: string;
  courtB: string;
}

/**
 * One league division of four players: six matches over two courts at ODD minutes (09:20, 09:07, 09:40, 10:15, 11:00, 11:20), every
 * one legal at the 20 minutes they were placed with. The division's match length is then set to 30, so `m0920` and `m0940` overlap on
 * court A as the board draws them (a hand-timed or since-lengthened board is how two matches come to overlap on one court).
 * `full` also locks `m1015`, starts the division and decides `m0920`, for a board that shows every kind of card (the division is started
 * BEFORE the length goes to 30: the start gate refuses the two matches that would then overlap on court A).
 */
export async function seedExactTimesBoard(request: APIRequestContext, opts: { full?: boolean } = {}): Promise<ExactTimesBoard> {
  const rand = Math.random().toString(36).slice(2, 6);
  const { courts } = await seedVenueWithCourts(request, ["Court A", "Court B"]);
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    name: `Exact times ${TAG}-${rand}`,
    visibility: "private",
    starts_on: DAY,
    ends_on: DAY,
  });
  expect(comp.status, JSON.stringify(comp.error)).toBeLessThan(300);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const divisionId = div.data!.id;
  await apiJson(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    ["Ada", "Bay", "Cy", "Dot"].map((n, i) => ({ kind: "individual", display_name: n, seed: i + 1 })),
  );
  const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", {
    seq: 1,
    kind: "league",
    name: "League",
  });
  const stageId = stage.data!.id;
  const settings = (matchMinutes: number) => ({
    config: {
      startAt: `${DAY}T09:00:00.000Z`,
      matchMinutes,
      gapMinutes: 0,
      courts: courts.map((c) => c.id),
      perEntrantMinRest: 0,
      blackouts: [],
      sessionWindows: [],
    },
  });
  const put20 = await apiJson<{ tz: string }>(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", settings(20));
  expect(put20.status, JSON.stringify(put20.error)).toBeLessThan(300);
  const tz = put20.data!.tz;
  const gen = await apiJson<{ fixtures: { id: string; round_no: number }[] }>(request, `/api/v1/stages/${stageId}/generate`, "POST");
  const fixtures = gen.data!.fixtures;
  expect(fixtures).toHaveLength(6);

  const byRound = (r: number) => fixtures.filter((f) => f.round_no === r);
  const [a, b] = [courts[0]!.id, courts[1]!.id];
  const plan: { id: string; hhmm: string; court: string }[] = [
    { id: byRound(1)[0]!.id, hhmm: "09:20", court: a },
    { id: byRound(1)[1]!.id, hhmm: "09:07", court: b },
    { id: byRound(2)[0]!.id, hhmm: "09:40", court: a },
    { id: byRound(2)[1]!.id, hhmm: "10:15", court: b },
    { id: byRound(3)[0]!.id, hhmm: "11:00", court: a },
    { id: byRound(3)[1]!.id, hhmm: "11:20", court: b },
  ];
  const applied = await apiJson(request, `/api/v1/stages/${stageId}/schedule/apply`, "POST", {
    assignments: plan.map((p) => ({ fixture_id: p.id, scheduled_at: instantAt(DAY, p.hhmm, tz), court_id: p.court })),
    source: "auto",
  });
  expect(applied.status, `${applied.error?.code ?? ""} ${applied.error?.message ?? ""}`).toBeLessThan(300);

  const seed: ExactTimesBoard = {
    divisionId,
    tz,
    m0920: plan[0]!.id,
    m0907: plan[1]!.id,
    m0940: plan[2]!.id,
    m1015: plan[3]!.id,
    m1120: plan[5]!.id,
    courtA: a,
    courtB: b,
  };
  if (opts.full) {
    const lock = await apiJson(request, `/api/v1/fixtures/${seed.m1015}`, "PATCH", { schedule_locked: true });
    expect(lock.status, JSON.stringify(lock.error)).toBeLessThan(300);
    const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
    expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
    await scoreFixture(request, seed.m0920, 2, 1);
  }
  const put30 = await apiJson(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", settings(30));
  expect(put30.status, JSON.stringify(put30.error)).toBeLessThan(300);
  return seed;
}
