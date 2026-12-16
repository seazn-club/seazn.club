// The rig the court view's test files share (hall TV court screens): the seeds that publish their divisions (a division in `setup`
// contributes nothing to a court, the publish gate), the links, a started match, a quick match and the database lifecycle. Moved
// verbatim out of court-view.test.ts when the 6b tests got their own file; behaviour unchanged. `vi.mock` calls cannot live here
// (they hoist per test file), so each test file keeps its own logger and analytics mocks.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, vi } from "vitest";
import { sql } from "@/lib/db";
import { createQuickMatchAnyFormat } from "@/server/usecases/__tests__/_quick-match-knockout";
import { at, seedCompetition as seedCompetitionRaw, seedDay as seedDayRaw, setOrgZone, setStatus, type Day, type Pair } from "@/server/usecases/__tests__/_match-day-seed";
import { hardDeleteQuickMatchCompetition } from "@/server/usecases/quick-match-delete";
import { resolveQuickMatchToken } from "@/server/usecases/quick-match-home";
import { hashVisitorKey, mintVisitorKey } from "@/server/usecases/quick-match-tokens";
import type { CreateQuickMatch } from "@/server/api-v1/schemas";
import { createTvLink, type TvLink } from "../links";
import type { CourtView } from "../court-view";

export const HAS_DB = !!process.env.DATABASE_URL;

/** A division in `setup` has published no schedule, and a court acts idle for it (the publish gate, header of court-view.ts). Every
 *  seed below publishes its divisions (`scheduled`), so the gate is exercised only by its own tests, which seed with the raw helpers. */
export const publish = async (competitionId: string): Promise<void> => {
  await sql`update divisions set status = 'scheduled' where competition_id = ${competitionId} and status = 'setup'`;
};
export async function seedDay(): Promise<Day> {
  const day = await seedDayRaw();
  await publish(day.comp.id);
  return day;
}
export const seedCompetition: typeof seedCompetitionRaw = async (...args) => {
  const comp = await seedCompetitionRaw(...args);
  await publish(comp.id);
  return comp;
};

export const pairsOf = (day: Day): { p1: Pair; p2: Pair; p3: Pair; p4: Pair } => {
  const [p1, p2, p3, p4] = day.comp.pairs;
  return { p1: p1!, p2: p2!, p3: p3!, p4: p4! };
};
export const courtLink = (day: Day, courtId: string, scoringQr?: boolean): Promise<TvLink> =>
  createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId, ...(scoringQr === undefined ? {} : { scoringQr }) });
export const wallLink = (day: Day): Promise<TvLink> => createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });

/** Started for real: a `core.start` score event at `minute` (the kick-off the read model reads) and the status it puts. */
export async function start(day: Day, fixtureId: string, minute: number): Promise<void> {
  await sql`
    insert into score_events (fixture_id, org_id, seq, type, payload, recorded_at)
    values (${fixtureId}, ${day.orgId}, 1, 'core.start', '{}', ${at(minute)})`;
  await setStatus(fixtureId, "in_play");
}

export const finish = (fixtureId: string): Promise<void> => setStatus(fixtureId, "decided");


/** Make one pair entrant's name carry a surname, so a mask has something to cut. */
export async function rename(entrantId: string, name: string): Promise<void> {
  await sql`update entrants set display_name = ${name} where id = ${entrantId}`;
}

let BADMINTON_V: string;
export const createdQuickMatchCompetitions: string[] = [];
export const SIDES = ["Ravi & Sam", "Priya & Tom", "Lee & Ana", "Jo & Max"];
/** `over` replaces any field of the create (a sport, its variant and kind, the guests' typed names): the badminton league of four pairs by default. */
export async function makeQuickMatch(
  format: "league" | "league_knockout" = "league",
  over: Partial<CreateQuickMatch> = {},
): Promise<Awaited<ReturnType<typeof resolveQuickMatchToken>> & object> {
  return (await makeQuickMatchWithToken(format, over)).qm;
}
/** The same, with the home token the guest holds (the credential a `/q/<token>` route is driven with). */
export async function makeQuickMatchWithToken(
  format: "league" | "league_knockout" = "league",
  over: Partial<CreateQuickMatch> = {},
): Promise<{ qm: NonNullable<Awaited<ReturnType<typeof resolveQuickMatchToken>>>; token: string }> {
  const input: CreateQuickMatch = {
    name: `TV qm ${randomUUID().slice(0, 8)}`,
    sport_key: "badminton",
    variant_key: BADMINTON_V,
    kind: "pair",
    format,
    qualifiers: format === "league_knockout" ? 2 : null,
    sides: SIDES,
    plays: 1,
    email: null,
    locale: "en",
    ...over,
  };
  const out = await createQuickMatchAnyFormat(input, { visitorHash: hashVisitorKey(mintVisitorKey()) });
  createdQuickMatchCompetitions.push(out.competitionId);
  const row = await resolveQuickMatchToken(out.token);
  if (!row) throw new Error(`precondition: quick match ${out.id} does not resolve`);
  return { qm: row, token: out.token };
}


export const cellOf = (wall: { courts: CourtView[] }, courtName: string) => {
  const cells = wall.courts.filter((c) => c.courtName === courtName);
  expect(cells, `one wall cell for ${courtName}`).toHaveLength(1);
  return { state: cells[0]!.state, fixtureId: cells[0]!.match?.fixtureId ?? null };
};
/** The whole cell of a wall (the court view the wall holds for that court), where `cellOf` reads its state and match alone. */
export const wholeCellOf = (wall: { courts: CourtView[] }, courtName: string): CourtView => {
  cellOf(wall, courtName);
  return wall.courts.find((c) => c.courtName === courtName)!;
};

/** The zone of the organisation a division belongs to: a division has no zone of its own, so this is the one zone every division of
 *  it (and every court of it) reads. */
export const setZone = setOrgZone;

/** Register the lifecycle every court view test file needs: the device-link key a quick match's create seals with, the system badminton
 *  variant, the quick matches this file made (hard-deleted after), and the shared sql client closed at the end. Call ONCE, at the top
 *  level of the test file. */
export function registerCourtViewRig(): void {
  vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex")); // a quick match's create seals a device-link secret
  beforeAll(async () => {
    if (!HAS_DB) return;
    const [row] = await sql<{ key: string }[]>`
      select key from sport_variants where sport_key = 'badminton' and is_system and org_id is null order by key limit 1`;
    if (!row) throw new Error("no system badminton variant: run `npm run sync:sports` against this database");
    BADMINTON_V = row.key;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!HAS_DB) return;
    for (const id of createdQuickMatchCompetitions) await hardDeleteQuickMatchCompetition(id).catch(() => undefined);
    const g = globalThis as { _sql?: { end(): Promise<void> } };
    const client = g._sql;
    g._sql = undefined;
    await client?.end();
  });
}
