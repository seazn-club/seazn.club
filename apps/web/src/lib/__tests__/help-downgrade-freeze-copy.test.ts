// B3: the freeze list in help/billing/downgrade.md ("Everything else waits for room: ...") named the schedule, entrants, registrations,
// formats, calling matches on Match Day and starting a stream - and missed the online chess round's own START writes, which the freeze also
// refuses (Match Day O4, owner 2026-11-17: open a round, resend an invite, +5 on a board, +5 to the round) while leaving its FINISH decisions
// (resync, let the game go on, settle) as free as scoring. The ledger of what the freeze guards is the SOURCE (every call of
// `assertCompetitionNotFrozen` under external-play/); this test holds the article to it: every guarded online write has words in the freeze
// list, and the finish decisions are named as the ones that keep working (freeze-guard-sites.test.ts pins that no finish door carries a guard).
// Single-sport reason: the writes are online chess's (an external-play usecase); no other sport has a round to open or a check-in to extend.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { reconcileFrozen, type HeldCandidate } from "@/server/usecases/entitlement-freeze";
import { helpArticle } from "./_help-copy";
import { planFiniteInt } from "./_plan-catalogue";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 });
});

const EXTERNAL_PLAY = join(process.cwd(), "src/server/usecases/external-play");
const CALL = /(?<![\w.])(assertNotFrozen|assertCompetitionNotFrozen)\(/;
const code = (src: string) => src.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");

/** The usecase files under external-play/ whose source calls a freeze guard (a real call: comments and the import line are not). */
function guardedFiles(): string[] {
  return readdirSync(EXTERNAL_PLAY)
    .filter((n) => /\.ts$/.test(n))
    .filter((n) => CALL.test(code(readFileSync(join(EXTERNAL_PLAY, n), "utf8")).replace(/^import .*$/gm, "")))
    .sort();
}

/** Each guarded file -> the words the freeze list uses for the write it guards (what a reader would look for), typed here from the product. */
const WORDS: Record<string, readonly string[]> = {
  "checkin-extend.ts": ["adding time to a check-in", "+5 min"],
  "invite.ts": ["re-sending a player's invite"],
  "open-round.ts": ["opening a round of online chess"],
};

/** The freeze list: the list item that says what waits for room (the read-only bullets, one line each). */
function freezeList(md: string): string {
  const para = md.split(/\n/).find((p) => p.includes("Everything else waits for room"));
  if (para === undefined) throw new Error("downgrade.md: the freeze list (\"Everything else waits for room\") is gone");
  return para.replace(/\s+/g, " ");
}

describe("billing/downgrade.md: the freeze list names the online chess round's guarded writes (B3)", () => {
  const md = helpArticle("downgrade");

  it("every external-play usecase that carries the freeze guard has words in the list, and the table names exactly them", () => {
    const files = guardedFiles();
    expect(files, "anti-vacuity: the guarded online writes found in the source").toEqual(Object.keys(WORDS).sort());
    const list = freezeList(md);
    let checked = 0;
    for (const file of files) {
      for (const w of WORDS[file]!) {
        expect(list, `${file}: the freeze list says "${w}"`).toContain(w);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: four phrases looked for").toBe(4);
  });

  it("the finish decisions of a held online board are said to keep working beside scoring (the ledger, freeze-guard-sites.test.ts, pins that no finish door carries the guard)", () => {
    const scoring = md.split(/\n/).find((p) => p.replace(/^- /, "").startsWith("**Matches still score.**"));
    expect(scoring, "the 'Matches still score' bullet exists").toBeDefined();
    const said = scoring!.replace(/\s+/g, " ");
    const words = ["resync it from Lichess", "let the game go on", "settle it"];
    for (const w of words) expect(said, `says "${w}"`).toContain(w);
    expect(words.length, "anti-vacuity: three decisions").toBe(3);
  });
});

// Plan-limits PR 1 gate fix (I2): the worked example at the foot of the page was written for a Community limit of 3 (four running
// competitions, ONE goes read-only, archiving the second oldest frees it). At a limit of 2 two of the four freeze and the example's
// Winter Cup stays read-only after Spring Ladder is archived, so the page contradicted the engine the day the figure moved. The typed-
// figure sweep cannot see it: the 3 was never written, only implied by the count of competitions in the story. The example now says
// "one running competition more than Community allows", which holds at every limit, and this test holds it to that: the page carries no
// number of its own, and the story is run through the REAL `reconcileFrozen` at every limit from 1 to 12. Single-sport reason: the
// freeze counts competitions, never sports. The expectations are the page's own claims; the engine is only what they are run against.
const LIMITS = Array.from({ length: 12 }, (_, i) => i + 1);

/** The worked example: the block quote that opens with "**Example**" (every line of it, markers stripped). */
function workedExample(md: string): string {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => /^>\s*\*\*Example\*\*\s*$/.test(l));
  if (start < 0) throw new Error("downgrade.md: the worked example (\"> **Example**\") is gone");
  const body: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (!l.startsWith(">")) break;
    body.push(l.replace(/^>\s?/, ""));
  }
  return body.join(" ").replace(/\s+/g, " ").trim();
}

const NUMBER_WORDS = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i;

describe("billing/downgrade.md: the worked example is true at every Community limit (I2)", () => {
  const example = workedExample(helpArticle("downgrade"));

  it("says what happens in words that carry no count of its own", () => {
    const claims = [
      "one running competition more than Community allows",
      "least recently used",
      "becomes **Read-only**",
      "stays read-only after that",
      "archives any other competition",
      "is editable again",
    ];
    for (const c of claims) expect(example, `the example says "${c}"`).toContain(c);
    // A count is what made the old example true at one limit only: whatever number or number word is left once the one
    // sanctioned phrase is taken out is a claim about a particular limit.
    const rest = example.replace("one running competition more than Community allows", "");
    expect(rest, "no digit in the example").not.toMatch(/\d/);
    expect(rest, "no number word in the example").not.toMatch(NUMBER_WORDS);
    expect(claims.length, "anti-vacuity: six claims looked for").toBe(6);
  });

  it("runs through reconcileFrozen at every limit: the least recent one freezes, scoring moves nothing, archiving any other thaws it", () => {
    let checked = 0;
    for (const limit of LIMITS) {
      // One running competition more than the limit. Winter Cup was created first and never scored; every other one has a later date.
      const winter: HeldCandidate = { id: "winter-cup", lastActiveAt: "2026-01-01T00:00:00Z", frozen: false };
      const others: HeldCandidate[] = Array.from({ length: limit }, (_, i) => ({
        id: `other-${String(i).padStart(2, "0")}`,
        lastActiveAt: new Date(Date.UTC(2026, 1, 1 + i)).toISOString(),
        frozen: false,
      }));
      const at = `at a limit of ${limit}`;

      const start = reconcileFrozen([winter, ...others], limit);
      expect([...start.frozen], `${at}: exactly Winter Cup becomes read-only`).toEqual(["winter-cup"]);
      expect(start.freeze, `${at}: it is the only one marked`).toEqual(["winter-cup"]);

      // "Scoring its match still works, and Winter Cup stays read-only after that": a point makes it the most recently active one.
      const scored: HeldCandidate = { ...winter, frozen: true, lastActiveAt: "2026-12-01T00:00:00Z" };
      const after = reconcileFrozen([scored, ...others], limit);
      expect([...after.frozen], `${at}: scoring leaves Winter Cup read-only`).toEqual(["winter-cup"]);
      expect([after.freeze, after.thaw], `${at}: scoring moves nothing`).toEqual([[], []]);

      // "archives any other competition": every one of the others, in turn.
      for (const gone of others) {
        const freed = reconcileFrozen([scored, ...others.filter((o) => o.id !== gone.id)], limit);
        expect(freed.thaw, `${at}: archiving ${gone.id} thaws Winter Cup`).toEqual(["winter-cup"]);
        expect(freed.frozen.size, `${at}: nothing stays read-only after ${gone.id} goes`).toBe(0);
        checked += 1;
      }
    }
    // 1 + 2 + ... + 12 archive cases
    expect(checked, "anti-vacuity: every (limit, archived competition) pair ran").toBe((LIMITS.length * (LIMITS.length + 1)) / 2);
  });

  describe.skipIf(!HAS_DB)("against the live matrix", () => {
    it("Community's active-competition figure is inside the swept limits, so the example was run at it", async () => {
      const figure = await planFiniteInt(sql, "community", "competitions.max_active");
      expect(LIMITS, `Community allows ${figure} active competitions`).toContain(figure);
    });
  });
});
