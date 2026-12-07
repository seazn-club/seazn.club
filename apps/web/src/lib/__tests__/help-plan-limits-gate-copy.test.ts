// Plan-limits PR 1 gate fix (m1, m2): two help pages that read the catalogue's new figures and said a thing the product does not do.
//
//   entrants/team-badges-and-bulk-enrolment.md  said a bulk request is refused as a whole at "the format's maximum on Pro". On Pro the
//     plan sets no entrants figure (the cell is NULL, so the token prints "the format's maximum"), and no ADD door checks a format's
//     maximum: the entrants door, the online-division cap and the CSV import never read it. The first DRAW does (`generate-tx.ts`,
//     FORMAT_TOO_MANY_ENTRANTS, which Start runs). The page now says where the refusal comes from.
//   billing/match-credits.md  worked example bought a 5-credit pack "to stream three finals in December". Community now gets 5 free
//     credits a month, so the pack was not needed. The example no longer counts matches or credits of its own: it names the free
//     credits by token and says the club streams MORE than they cover, which stays true whatever the figure becomes.
//
// Single-sport reason: neither claim reads a sport (an add door and a credit balance are sport-blind).
import { describe, expect, it } from "vitest";
import { helpArticleBySlug, webSource } from "./_help-copy";

/** Source with comment lines dropped, so a word in a comment never counts as the code reading it. */
const code = (src: string) => src.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");

/** The worked example: the block quote that opens with "**Example**" (markers stripped, one line). */
function workedExample(md: string): string {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => /^>\s*\*\*Example\*\*\s*$/.test(l));
  if (start < 0) throw new Error("the worked example (\"> **Example**\") is gone");
  const body: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (!l.startsWith(">")) break;
    body.push(l.replace(/^>\s?/, ""));
  }
  return body.join(" ").replace(/\s+/g, " ").trim();
}

describe("entrants/team-badges-and-bulk-enrolment.md: the format's maximum is checked at Start, not at the add (m1)", () => {
  const ADD_DOORS = ["server/usecases/entrants.ts", "server/external-play/online-entrant-cap.ts", "server/usecases/imports.ts"];
  const READS_FORMAT_MAX = /\bformatMaxEntrants\b|\bformatMaxGate\b|FORMAT_TOO_MANY_ENTRANTS/;

  it("no add door reads a format's maximum, and the draw does (known positive beside the negatives)", () => {
    expect(READS_FORMAT_MAX.test(code(webSource("server/usecases/stages/generate-tx.ts"))), "the draw refuses a field past its format's maximum").toBe(true);
    for (const door of ADD_DOORS) {
      expect(READS_FORMAT_MAX.test(code(webSource(door))), `${door} does not read a format's maximum`).toBe(false);
    }
    expect(ADD_DOORS.length, "anti-vacuity: three add doors looked at").toBe(3);
  });

  it("a late add into a running league or group goes through the door that does read it", () => {
    expect(code(webSource("server/usecases/entrants.ts")), "the add door hands a late add on").toMatch(/\badmitTableLateEntrant\(/);
    expect(READS_FORMAT_MAX.test(code(webSource("server/usecases/roundrobin-late-entry.ts"))), "the late-entry door refuses past the format's maximum").toBe(true);
  });

  it("the page says the limit is checked when the division starts, and never says the bulk request is refused for the Pro limit", () => {
    const md = helpArticleBySlug("entrants/team-badges-and-bulk-enrolment");
    const para = md.split("\n").find((l) => l.includes("A request that would go over it"));
    expect(para, "the plan-limit paragraph exists").toBeDefined();
    const text = para!.replace(/\s+/g, " ");
    expect(text, "names the Community limit by token").toContain("{{plan:entrants.per_division.max:community}} on Community");
    expect(text, "says where the format's limit bites").toContain("Before the division starts, that limit is checked when you start the division, not when you add entrants");
    expect(text, "says what a running stage does").toContain("Once a league or group stage is running, a bulk request that would take it past that limit is refused as a whole");
    expect(text, "says the plan's figure counts places held and stops applying once the division runs").toContain(
      "once it is running, a late entry goes ahead past the plan's figure",
    );
    // The old sentence put Pro inside "refused as a whole": the Pro token may only appear after the Start sentence's lead.
    const refusal = text.slice(text.indexOf("A request that would go over it"), text.indexOf("On Pro"));
    expect(refusal, "the whole-request refusal is the Community one").not.toContain("{{plan:entrants.per_division.max:pro}}");
  });
});

describe("billing/match-credits.md: the worked example needs the pack, whatever the free figure is (m2)", () => {
  const example = workedExample(helpArticleBySlug("billing/match-credits"));

  it("names the free credits by token, says the club wants more than they cover, and counts nothing of its own", () => {
    expect(example, "free credits by token").toContain("{{plan:streaming.credits.monthly:community}}");
    expect(example, "the club wants more than the free credits").toContain("more matches than its free credits cover");
    expect(example, "so it buys a pack").toContain("so it buys a pack");
    // A typed count is what made the old example sell a pack nobody needed (5 free credits against three finals): once the
    // date, the "0 of <token> used" meter and the tokens are out, no digit and no number word may be left.
    const rest = example.replace(/\{\{[^}]*\}\}/g, "").replace(/\b22 November\b/, "").replace(/\bat 0 of\b/, "");
    expect(rest, "no digit left").not.toMatch(/\d/);
    expect(rest, "no number word left").not.toMatch(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/i);
  });
});
