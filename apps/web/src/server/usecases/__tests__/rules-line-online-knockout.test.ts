// What a match's own rules lines say of a drawn match in a chess knockout: the organiser's Match format, Match Day's court, the pad's
// "rules changed" banner and the refusal a stale pad gets. Online the stage's own extra games settle it (`stages.config.extraGames`), and the
// engine's cfg cannot say which; over the board it is the engine's own tie-break; a Swiss match can end level.
//
// The words are the dictionary's and the clocks the design's (5+3 then 3+2, or one game of 3+2). The witness is the public match page.
// Real Postgres; skipped without DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import enPublic from "@/dictionaries/en/public.json";
import { sql } from "@/lib/db";
import type { Dict } from "@/lib/i18n-constants";
import type { MatchCentreDocT } from "@/server/public-site/match-centre-schema";
import { mintOrgOwnerAuth } from "../external-play/auth";
import { fixtureFormatLines, getFixtureRules, loadFixtureMatchRules } from "../fixtures";
import { publicFixture } from "../public";
import { scoreEvent } from "../scoring";
import { seedOnlineChessFixture } from "./_external-play-seed";
import { seedKnockoutGame } from "./_extra-games-seed";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (HAS_DB) await sql.end();
});

const EN = enPublic as unknown as Dict;

const knockout = (onlinePlay: "lichess" | "off", extraGames?: "two" | "one" | "none") => async () => {
  const g = await seedKnockoutGame({ extraGames });
  if (onlinePlay === "off") await sql`update divisions set config = config || '{"onlinePlay":"off"}' where id = ${g.divisionId}`;
  return g;
};
/** `preset`: the match plays its division's own rules, where the public page keeps the preset's name. */
const CASES: { name: string; seed: () => Promise<{ orgId: string; fixtureId: string }>; drawn: string; preset?: true }[] = [
  { name: "online, two extra games", seed: knockout("lichess", "two"), drawn: ", two extra games after a draw (5+3, then 3+2), a match still level after that waits for the organiser" },
  { name: "online, one extra game", seed: knockout("lichess", "one"), drawn: ", one extra game after a draw (3+2), a match still level after that waits for the organiser" },
  { name: "online, no extra game", seed: knockout("lichess", "none"), drawn: ", level matches wait for the organiser" },
  { name: "online, a stage from before the setting", seed: knockout("lichess"), drawn: ", level matches wait for the organiser", preset: true },
  { name: "over the board", seed: knockout("off"), drawn: ", rapid tie-break, blitz tie-break, Armageddon", preset: true },
  { name: "an online Swiss", seed: () => seedOnlineChessFixture({ onlinePlay: "lichess", divisionStarted: true, linked: true, scheduledAt: new Date("2026-10-01T12:10:00.000Z"), clock: { base: 600, increment: 5 } }), drawn: "", preset: true },
];

describe.skipIf(!HAS_DB)("the rules lines of a chess match say how a drawn one is settled", () => {
  it.each(CASES)("$name", { timeout: 60_000 }, async ({ seed, drawn, preset }) => {
    const { orgId, fixtureId } = await seed();
    const auth = await mintOrgOwnerAuth(orgId);
    const rules = await getFixtureRules(auth, fixtureId, EN);
    const { stageLine, effectiveLine } = await loadFixtureMatchRules(auth, fixtureId, EN);
    const matchDay = (await fixtureFormatLines(auth, [fixtureId], EN)).get(fixtureId);
    const stale = await scoreEvent(auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {}, rules_version: rules.rules_version + 1 }).catch((e: unknown) => e);
    const line = `Classical time control, 10 min + 5 s${drawn}`;
    expect({ banner: rules.format_line, stageLine, effectiveLine, matchDay, refusal: (stale as { extra?: { format?: string } }).extra?.format }).toEqual({
      banner: line, stageLine: line, effectiveLine: line, matchDay: line, refusal: line,
    });
    const { match_centre } = (await publicFixture(fixtureId)) as { match_centre: MatchCentreDocT };
    const said = String(match_centre.info.rows.find((r) => r.label.key === "matchCentre.info.format")?.value.params?.format);
    if (!preset) expect(said).toBe(line);
  });
});
