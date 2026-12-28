// A running ladder whose players have accounts, for the suites that read the mails its challenges owe (W7b PR 2 Task 4). Written through the real
// usecases; it queues mail and sends none.
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { acceptChallenge, challengeAsPlayer, reportResult } from "../ladder-selfserve";
import { startDivision } from "../schedule";
import { createStages } from "../stages";
import { GENERIC_CONFIG, makeUser, seedOrg } from "./_seed";

export const LADDER_NAMES = ["Ana One", "Ben Two", "Cal Three", "Dee Four"] as const;

export interface MailLadder {
  auth: AuthCtx;
  stageId: string;
  divisionId: string;
  divisionName: string;
  /** Entrant ids by the rung they start on, top first. */
  ids: string[];
  /** The accounts of each entrant's people, in the same order. */
  users: { id: string; email: string }[][];
}

/** Four entries, `LADDER_NAMES` in rung order, one or two people each. Generic: nothing in a mail or on a date reads the sport. */
export async function seedMailLadder({ people = 1, youth = false }: { people?: 1 | 2; youth?: boolean } = {}): Promise<MailLadder> {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ladder mail " + randomUUID().slice(0, 6), visibility: "public", branding: {} });
  const divisionName = `Ladder ${randomUUID().slice(0, 8)}`;
  const division = await createDivision(auth, comp.id, { name: divisionName, slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  await sql`update divisions set youth = ${youth} where id = ${division.id}`;
  const users = await Promise.all(LADDER_NAMES.map((_, i) => Promise.all(Array.from({ length: people }, (_, n) => makeUser(`rung${i + 1}${n}`)))));
  const entries: Parameters<typeof createEntrants>[2] = [];
  for (const [i, display_name] of LADDER_NAMES.entries()) {
    const persons = await Promise.all(
      users[i]!.map(async (u, n) => {
        const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, user_id) values (${auth.orgId}, ${`${display_name} ${n}`}, ${u.id}) returning id`;
        return p!.id;
      }),
    );
    entries.push({
      kind: people === 1 ? "individual" : "pair", display_name, seed: i + 1, members: persons.map((person_id) => ({ person_id, is_captain: false })),
    } as (typeof entries)[number]);
  }
  const rows = await createEntrants(auth, division.id, entries);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "ladder" as never, name: "Club ladder", config: {} });
  await startDivision(auth, division.id);
  return { auth, stageId: stage!.id, divisionId: division.id, divisionName, ids: rows.map((r) => r.id), users };
}

/** The player on rung `from` challenges the one on rung `to`; returns their match. */
export async function sendChallenge(r: MailLadder, from: number, to: number): Promise<string> {
  const sent = await challengeAsPlayer(r.users[from - 1]![0]!.id, { stage_id: r.stageId, challenger_id: r.ids[from - 1]!, opponent_id: r.ids[to - 1]! });
  return sent.fixture_id;
}

/** The score `acceptAndReport` sends. */
export const REPORTED = { kind: "totals", home: 21, away: 11 } as const;

/** Rung 2 accepts the challenge rung 4 sent them, and rung 4 reports that they won it. */
export async function acceptAndReport(r: MailLadder, fixtureId: string): Promise<void> {
  await acceptChallenge(r.users[1]![0]!.id, fixtureId);
  await reportResult(r.users[3]![0]!.id, fixtureId, REPORTED);
}

/** Rung 4 challenges rung 2, and it is accepted and reported. */
export async function reportedChallenge(r: MailLadder): Promise<string> {
  const fixtureId = await sendChallenge(r, 4, 2);
  await acceptAndReport(r, fixtureId);
  return fixtureId;
}
