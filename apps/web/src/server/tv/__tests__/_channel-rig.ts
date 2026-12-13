// The seeds the slideshow channel's seam tests share (hall TV slideshow, Task 7): an organisation, a competition and a division built
// through the REAL usecases (entrants, one drawn stage, a real Start), as `channel-view.test.ts` builds its own. Copied, not imported:
// that file's seeds are private to it and a test file's helpers are not an API. `vi.mock` cannot live here.
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { declaredVariant } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { seedOrg } from "@/server/usecases/__tests__/_seed";

export type Sport = "badminton" | "football";
const VARIANT: Record<Sport, string> = { badminton: "bwf", football: "11-a-side" };

export interface Line {
  id: string;
  home: string;
  away: string;
}
export interface Div {
  id: string;
  name: string;
  sport: Sport;
  lines: Line[];
}

export async function org(): Promise<{ auth: AuthCtx; orgSlug: string }> {
  const { auth } = await seedOrg("pro");
  await sql`update organizations set timezone = 'Europe/Amsterdam' where id = ${auth.orgId}`;
  const [row] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, orgSlug: row!.slug };
}

/** A PRIVATE competition by default: a slideshow link shows it all the same (owner question O4), and that is what the seam proves. */
export const competition = (auth: AuthCtx, visibility: "public" | "private" = "private") =>
  createCompetition(auth, { ends_on: "2030-12-31", name: `Channel ${randomUUID().slice(0, 6)}`, visibility, branding: {} });

const member = (full_name: string) => ({
  new_person: { full_name, dob: null, gender: null },
  squad_number: null,
  default_position_key: null,
  is_captain: false,
  roles: [] as string[],
});

/** A division with `names` entrants, one drawn stage (`league` or `knockout`), and started (a real Start). */
export async function division(
  auth: AuthCtx,
  competitionId: string,
  name: string,
  o: { sport: Sport; names: string[]; stage: "league" | "knockout" },
): Promise<Div> {
  const module_ = builtinModules.find((m) => m.key === o.sport)!;
  const variant = declaredVariant(o.sport, VARIANT[o.sport]);
  const created = await createDivision(auth, competitionId, {
    name,
    sport_key: o.sport,
    variant_key: variant,
    config: (module_.variants as Record<string, unknown>)[variant] as Record<string, unknown>,
  });
  const kind = module_.entrantModel?.defaultKind ?? "individual";
  await createEntrants(
    auth,
    created.id,
    o.names.map((n, i) => ({ kind, display_name: n, seed: i + 1, members: kind === "individual" ? [member(n)] : [] })) as never,
  );
  const [stage] = await createStages(auth, created.id, { seq: 1, kind: o.stage, name: o.stage === "league" ? "League" : "Cup", config: {} } as never);
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, created.id);
  const lines = await sql<Line[]>`
    select f.id, h.display_name as home, a.display_name as away
      from fixtures f
      join entrants h on h.id = f.home_entrant_id
      join entrants a on a.id = f.away_entrant_id
     where f.division_id = ${created.id}
     order by f.round_no, f.seq_in_round, f.id`;
  return { id: created.id, name, sport: o.sport, lines };
}
