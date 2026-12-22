// P2 #314: the real producers of two refusals the organiser saw as developer English now carry what the reader maps to its own
// sentence (lib/stage-ready-refusal.ts): a stage drawn with fewer than 2 active entrants carries `reason: too_few_entrants` (the
// generic draw, generate-tx.ts, and the Swiss field check, swiss-gen.ts), and Start on a division with no stage carries the code
// DIVISION_NO_STAGES (schedule/publish.ts). The refusals' conditions are unchanged: the same press is refused, with more said.
import { afterAll, describe, expect, it } from "vitest";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { createStages, generateStageFixtures } from "../stages";
import { startDivision } from "../schedule/publish";
import { refuseSwissFieldUnderTwo } from "../stages/swiss-gen";
import { GENERIC_CONFIG, seedOrg } from "./_seed";
import { DIVISION_NO_STAGES, TOO_FEW_ENTRANTS_REASON } from "@/lib/stage-ready-refusal";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

async function seedDivision(entrants: number) {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "P2 314", visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  if (entrants > 0) {
    await createEntrants(
      auth,
      division.id,
      Array.from({ length: entrants }, (_, i) => ({ kind: "individual" as const, display_name: `Entrant ${i + 1}`, seed: i + 1, members: [] })),
    );
  }
  return { auth, divisionId: division.id };
}

describe("P2 #314 the refusals carry their reason or code", () => {
  it("Swiss: a round's field under 2 is refused with the reason (the pure check every Pair runs)", () => {
    let caught: unknown;
    try {
      refuseSwissFieldUnderTwo("s1", 1);
    } catch (e) {
      caught = e;
    }
    expect((caught as { code?: string }).code).toBe("STAGE_NOT_READY");
    expect((caught as { data?: Record<string, unknown> }).data).toMatchObject({ reason: TOO_FEW_ENTRANTS_REASON, entrants: 1 });
    // Positive pair: a field of 2 is not refused.
    expect(() => refuseSwissFieldUnderTwo("s1", 2)).not.toThrow();
  });

  it.skipIf(!HAS_DB)("a league of one entrant is refused with the reason; a division with no stage refuses Start with the code", async () => {
    const one = await seedDivision(1);
    const [stage] = await createStages(one.auth, one.divisionId, { seq: 1, kind: "league", name: "League", config: {} });
    const refused = await generateStageFixtures(one.auth, stage!.id).then(
      () => null,
      (e: unknown) => e as { code?: string; data?: Record<string, unknown> },
    );
    expect(refused, "one entrant cannot be drawn").not.toBeNull();
    expect(refused!.code).toBe("STAGE_NOT_READY");
    expect(refused!.data).toMatchObject({ reason: TOO_FEW_ENTRANTS_REASON, entrants: 1 });

    const bare = await seedDivision(2);
    const start = await startDivision(bare.auth, bare.divisionId).then(
      () => null,
      (e: unknown) => e as { status?: number; code?: string },
    );
    expect(start, "no stage: Start is refused").not.toBeNull();
    expect(start!.status).toBe(422);
    expect(start!.code).toBe(DIVISION_NO_STAGES);
  });
});
