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
import { afterAll, describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import { sql } from "@/lib/db";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION } from "@/lib/online-chess-cap";
import { ONLINE_SIZES } from "@/lib/online-chess-package";
import { resolveOnlineTokens } from "@/server/help-tokens";
import { OPENING_PLAN, openingKnobs } from "@/lib/division-builder/model";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { buildTemplateStages } from "@/lib/format-templates";
import { templateLocksFor } from "@/server/usecases/format-gates";
import { planBool, planInt } from "./_plan-catalogue";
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

  it("the plan's limit IS checked as entrants are added: the entrants door and the CSV import each run it, and both help pages say so", () => {
    expect(code(webSource("server/usecases/entrants.ts")), "the add door judges the plan's cap").toMatch(/\bassertEntrantRoomIn\(/);
    expect(code(webSource("server/usecases/imports.ts")), "the import judges the plan's cap").toMatch(/\bassertImportEntrantRoom\(/);
    const said = (slug: string) => helpArticleBySlug(slug).replace(/\s+/g, " ");
    expect(said("entrants/team-badges-and-bulk-enrolment"), "this page").toContain("the plan's limit is checked as entrants are added");
    expect(said("getting-started/add-a-division"), "the page it must agree with").toContain("The plan's limit is checked as entrants are added, and the format's maximum when you start the division");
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
    expect(text, "says the plan's limit is checked as entrants are added").toContain("the plan's limit is checked as entrants are added");
    expect(text, "says it is the FORMAT's maximum that is checked at Start").toContain("the format's maximum is checked when you start the division, not when you add entrants");
    expect(text, "and never calls the Start check 'that limit' (a Community reader reads it as the plan's)").not.toContain("that limit is checked when you start");
    expect(text, "says what a running stage does").toContain("Once a league or group stage is running, a bulk request that would take it past the format's maximum is refused as a whole");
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

// Plan limits PR 2, B3: the builder's Format step states the entrant limit on the picked card. The help page says what the line reads and
// where it comes from; both quoted sentences are the dictionary's own, and the claim "no plan limit applies" is read from the table.
//
// Single-sport reason: the line reads a format's maximum and the plan's figure, never a sport.
const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

describe("getting-started/add-a-division.md: the Format step's limit line (B3)", () => {
  const ui = enUi as Record<string, string>;
  const para = (() => {
    const line = helpArticleBySlug("getting-started/add-a-division").split("\n").find((l) => l.startsWith("The picked format's card ends with a line"));
    if (line === undefined) throw new Error("the paragraph about the Format step's limit line is gone");
    return line.replace(/\s+/g, " ");
  })();

  it("quotes the two Community sentences and the Pro sentence as the dictionary words them, with the Community figure as a token", () => {
    // The dictionary holds its non-breaking spaces (the line breaks only before "Pro"); the page's prose quotes the words with plain ones.
    const plain = (text: string) => text.replaceAll("\u00a0", " ");
    const community = plain(ui["divBuilder.card.capCommunity"]!);
    const format = plain(ui["divBuilder.card.maxEntrants"]!);
    const [before, afterCap] = community.split("{cap}");
    // "Community: up to {cap} teams or players · Pro: up to {max}": the page quotes everything up to the format's figure.
    expect(para, "the Community sentence, up to the format's figure").toContain(`"${before}{{plan:entrants.per_division.max:community}}${afterCap!.replace(" {max}", "")}"`);
    expect(para, "the format-only sentence's lead").toContain(`"${format.replace(" {max} entrants", "")}"`);
    let checked = 0;
    for (const word of ["Community", "Pro", "Event Pass", "no maximum", "start the division"]) {
      expect(para, `the paragraph names ${word}`).toContain(word);
      checked++;
    }
    expect(checked, "anti-vacuity: five claims read").toBe(5);
  });

  it.skipIf(!HAS_DB)("names the formats that carry the Pro badge for Community, with each one's own maximum, and no line for the one that has none", async () => {
    const locks = templateLocksFor({ doubleElim: await planBool(sql, "community", "formats.double_elim"), advanced: await planBool(sql, "community", "formats.advanced") });
    const gated = Object.keys(locks);
    expect(gated.length, "anti-vacuity: Community has gated formats").toBeGreaterThan(0);
    const bounded: string[] = [];
    const unbounded: string[] = [];
    for (const key of gated) {
      const label = ui[`format.template.${key}.label`]!;
      expect(para, `${key} is named by its card's own label`).toContain(label);
      const max = formatMaxEntrants(buildTemplateStages(key, openingKnobs(OPENING_PLAN.entrants))[0]!);
      (max === null ? unbounded : bounded).push(label);
      if (max !== null) expect(para, `${key}: the page quotes its card's line`).toContain(`"${ui["divBuilder.card.maxEntrants"]!.replaceAll("\u00a0", " ").replace("{max}", String(max))}"`);
    }
    expect(bounded.sort(), "W7a: the session formats have the engine's maximum").toEqual(["Americano", "Mexicano"]);
    expect(unbounded, "the one format the page says shows no line").toEqual(["Ladder"]);
    // The page names no more formats than the badge does: the three it lists are exactly the gated ones.
    const listed = ["Americano", "Mexicano", "Ladder"];
    expect(gated.map((k) => ui[`format.template.${k}.label`]).sort(), "the list on the page is the badge's own").toEqual([...listed].sort());
    expect(para).toContain("a Ladder has no maximum, so its card shows no line at all");
  });

  it("says an Online Chess division's line never states more than the largest size on sale, by the token that prints it (B3 fix round; D4: 256 left sale)", () => {
    expect(para, "the clause is on the page").toContain("On an Online Chess division the line never states more than {{online:largest}} entrants");
    // The token's figure IS the largest size on sale, the most the card states for an online division (`capLine`): equal, or the clause is
    // false. It is NOT the platform line the doors still judge at (256), which only a package stored at 256 reaches.
    expect(resolveOnlineTokens("{{online:largest}}"), "the figure the clause prints").toBe(String(ONLINE_SIZES[ONLINE_SIZES.length - 1]));
    expect(resolveOnlineTokens("{{online:largest}}"), "the right answer differs from the platform line").not.toBe(String(ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION));
    expect(para, "the page no longer prints the platform line as what an online division holds").not.toContain("{{online:cap}}");
  });

  it("says the line on Pro and with an Event Pass is the lower of that plan's figure and the format's maximum, each figure a plan token (D8)", () => {
    expect(para, "Pro's figure is the token").toContain("the lower of {{plan:entrants.per_division.max:pro}} and the format's own maximum");
    expect(para, "the Event Pass's figure is the token").toContain("the lower of {{plan:entrants.per_division.max:event_pass}} and the format's maximum");
    expect(para, "the page no longer says no plan limit applies").not.toMatch(/no plan limit applies/i);
  });

  // The owner's decision, 2026-12-13: Community 16, Pro 64, Event Pass 128. Every plan states a figure of its own, so no sentence on the page may
  // read a NULL cell as "the format's maximum" for Pro or the pass. Typed here ONCE, as the decision; the page itself quotes tokens.
  it.skipIf(!HAS_DB)("every plan's entrants cell is the owner's figure, so Pro's and the pass's line is a number, never 'no plan limit'", async () => {
    const decided = { community: 16, pro: 64, event_pass: 128 };
    const read: Record<string, number | null> = {};
    for (const plan of Object.keys(decided)) read[plan] = await planInt(sql, plan, "entrants.per_division.max");
    expect(read, "plan_entitlements, per plan").toEqual(decided);
  });
});
