// The match's place in words on the phone's start screen, for matches the product's own use-cases made. The expected words come from the
// product's namers (`poolLabel`, `roundRoleLabel`, the dictionaries), never typed. Single sport: nothing here reads the sport but its name.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import en from "@/dictionaries/en/public.json";
import nl from "@/dictionaries/nl/public.json";
import { poolLabel } from "@/lib/pool-label";
import { roundRoleLabel } from "@/lib/round-role-label";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { msgFor } from "@/lib/messages-i18n";
import type { MessageKey } from "@/lib/messages";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { createStages, generateStageFixtures } from "../stages";
import { hashVisitorKey, mintVisitorKey } from "../quick-match-tokens";
import { matchPlaceOf } from "../match-place";
import { seedBracket } from "../../engine-db/__tests__/helpers/seed-bracket";
import { createQuickMatchAnyFormat } from "./_quick-match-knockout";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex"));
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const say = (locale: "en" | "nl") => (key: MessageKey, vars?: Record<string, string | number>) => msgFor(locale, key, vars);
const m = say("en");
interface Row {
  id: string;
  round_no: number;
  fixture_no: number;
  pool: string | null;
}
const matchesOf = (divisionId: string) => sql<Row[]>`
  select f.id, f.round_no, f.fixture_no, p.key as pool from fixtures f left join pools p on p.id = f.pool_id
  where f.division_id = ${divisionId} order by f.fixture_no`;

async function seed(entrants: number, stage: { kind: "group" | "knockout" | "league" | "swiss"; name: string; config: Record<string, unknown> }) {
  const { auth } = await seedOrg("pro");
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: "Autumn Cup", visibility: "private", branding: {} });
  const division = await createDivision(auth, competition.id, { name: "Open Singles", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  await createEntrants(auth, division.id, Array.from({ length: entrants }, (_, i) => ({ kind: "individual" as const, display_name: `P${i + 1}`, seed: i + 1, members: [] })));
  const [made] = await createStages(auth, division.id, { seq: 1, ...stage });
  await generateStageFixtures(auth, made!.id);
  return { orgId: auth.orgId, rows: await matchesOf(division.id) };
}

describe.skipIf(!HAS_DB)("matchPlaceOf", () => {
  it("groups: the competition, the division, then the group, the round and the match, in the reader's words", async () => {
    const { orgId, rows } = await seed(8, { kind: "group", name: "Groups", config: { pools: { count: 2 } } });
    const match = rows.find((r) => r.pool === "B" && r.round_no === 2)!;
    for (const [locale, dict] of [["en", en], ["nl", nl]] as const) {
      const t = say(locale);
      const at = [poolLabel(dict, "B"), t("schedule.round", { n: 2 }), t("breadcrumb.match", { no: match.fixture_no })].join(" · ");
      expect(await matchPlaceOf(orgId, match.id, t, dict)).toEqual(["Autumn Cup", "Open Singles", at]);
    }
  });

  it("a stage with one group, a league and Swiss say the stage's own name", async () => {
    let checked = 0;
    for (const stage of [
      { kind: "group", name: "First stage", config: { pools: { count: 1 } } },
      { kind: "league", name: "Season", config: {} },
      { kind: "swiss", name: "Swiss rounds", config: { rounds: 3 } },
    ] as const) {
      const { orgId, rows } = await seed(4, stage);
      const first = rows[0]!;
      const at = [stage.name, m("schedule.round", { n: first.round_no }), m("breadcrumb.match", { no: first.fixture_no })].join(" · ");
      expect((await matchPlaceOf(orgId, first.id, m, en))[2], stage.kind).toBe(at);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a knockout says the round by its name", async () => {
    const { orgId, rows } = await seed(8, { kind: "knockout", name: "Knockout", config: {} });
    const lines = await Promise.all([rows[0]!, rows.at(-1)!].map(({ id }) => matchPlaceOf(orgId, id, m, en)));
    const words = lines.map((line) => line[2]!.split(" · "));
    expect(words.map(([stage, round]) => [stage, round])).toEqual([
      ["Knockout", roundRoleLabel(m, { kind: "quarter_final" })],
      ["Knockout", roundRoleLabel(m, { kind: "final" })],
    ]);
  });

  it("a ladder says its stage and that the match is a challenge", async () => {
    const { auth, stageId, fixtureIds } = await seedBracket({ sport: "generic", variant: "score", stageKind: "ladder", entrants: 2 });
    const [at] = await sql<{ stage: string; no: number }[]>`
      select s.name as stage, f.fixture_no as no from stages s join fixtures f on f.stage_id = s.id where s.id = ${stageId} and f.id = ${fixtureIds[0]!}`;
    expect((await matchPlaceOf(auth.orgId, fixtureIds[0]!, m, en))[2]).toBe([at!.stage, m("schedule.challenge"), m("breadcrumb.match", { no: at!.no })].join(" · "));
  });

  it("a quick match says so, with its sport and format; the round only when there is more than one match", async () => {
    const [variant] = await sql<{ key: string }[]>`select key from sport_variants where sport_key = 'badminton' and is_system and org_id is null order by key limit 1`;
    const make = async (sides: string[], format: "league" | "knockout") => {
      const made = await createQuickMatchAnyFormat(
        { name: `QM ${randomUUID().slice(0, 8)}`, sport_key: "badminton", variant_key: variant!.key, kind: "pair", format, sides, plays: 1, email: null, locale: "en" },
        { visitorHash: hashVisitorKey(mintVisitorKey()) },
      );
      return (await matchesOf(made.divisionId))[0]!.id;
    };
    const named = (format: MessageKey) => [m("quickMatch.home.title"), `${m("sport.badminton")} · ${m(format)}`];
    expect(await matchPlaceOf(QUICK_MATCH_SYSTEM_ORG_ID, await make(["A & B", "C & D"], "league"), m, en)).toEqual(named("quickMatch.format.league"));
    expect(await matchPlaceOf(QUICK_MATCH_SYSTEM_ORG_ID, await make(["A & B", "C & D", "E & F", "G & H"], "knockout"), m, en)).toEqual([
      ...named("quickMatch.format.knockout"),
      roundRoleLabel(m, { kind: "semi_final" }),
    ]);
  });
});
