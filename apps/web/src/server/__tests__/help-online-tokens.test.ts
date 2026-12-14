// Online Chess figures in help: `{{online:...}}` renders the price leaf's own numbers (lib/online-chess-package.ts) instead of
// having them typed into Markdown (spec 2026-11-23-online-chess-credits-design.md §15 "the help price table"; plan Task 13 carry (3)).
// The leaf is import-free and needs no database, so these tokens resolve with no plan table, anywhere help renders.
//
// Grammar: `{{online:largest}}`, `{{online:smallest}}`, `{{online:cap}}` and `{{online:row:<1..4>:<size|price|cameras|rounds>}}` (a row of
// the sizes on sale, counted from 1, as the table prints it). A token that is not exactly one of those THROWS naming it: a help page
// showing a hole where a price belongs is worse than a failed render.
//
// A price is credits per 16 players (a plan figure, `online_chess.credits_per_16`) times the size over 16, so the two price fields read
// the rate from the plan table the caller passes, as a plan token does; without a table they stay as written.
//
// Expected values are the SPEC's, typed here (decision 5's table with V577's rate of 2, and P1's round rule), never read back from
// the leaf. 256 left sale in plan-limits PR 4, so the table has four rows:
//   size   16  32  64  128
//   price   2   4   8   16   (credits, without the Fair-play camera; 2 per 16 players)
//   camera  4   8  16   32
//   rounds  6   7   8    9   (log2(size) + 2)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ONLINE_SIZES } from "@/lib/online-chess-package";
import type { MatrixData } from "@/lib/pricing-matrix";
import { allHelpArticles, renderHelpArticle } from "@/server/help-content";
import { helpPlainText } from "./_help-plain-text";
import { hasHelpTokens, ONLINE_RATE_FEATURE, onlineRateFrom, resolveOnlineTokens } from "@/server/help-tokens";
import en from "@/dictionaries/en/ui.json";

const SPEC = {
  size: [16, 32, 64, 128],
  price: [2, 4, 8, 16],
  cameras: [4, 8, 16, 32],
  rounds: [6, 7, 8, 9],
} as const;
const FIELDS = ["size", "price", "cameras", "rounds"] as const;
const SPEC_RATE = 2; // V577: community 2, pro 2.

/** The plan table's rate row as the migration seeds it (a plan with no row, like the Event Pass, is simply absent). */
const cell = (n: number | null) => ({ int_value: n, bool_value: null });
const matrixAt = (rate: number | null, plans: readonly string[] = ["community", "pro"]): MatrixData => ({
  [ONLINE_RATE_FEATURE]: Object.fromEntries(plans.map((p) => [p, cell(rate)])),
});
const SEEDED = matrixAt(SPEC_RATE);

describe("resolveOnlineTokens: the sizes on sale, row by row", () => {
  it("every row and field is the spec's figure (anti-vacuity: 16 cells)", () => {
    let cells = 0;
    for (let row = 1; row <= 4; row += 1) {
      for (const field of FIELDS) {
        expect(resolveOnlineTokens(`{{online:row:${row}:${field}}}`, SEEDED), `row ${row} ${field}`).toBe(String(SPEC[field][row - 1]));
        cells += 1;
      }
    }
    expect(cells).toBe(16);
  });

  it("the sizes on sale are the spec's four (256 is off sale): the leaf and the spec agree on the length, so the help table cannot silently lose or gain a row", () => {
    expect([...ONLINE_SIZES]).toEqual([...SPEC.size]);
  });

  it("a fifth row is a near miss now: 256 left sale, so there is no row for it", () => {
    expect(() => resolveOnlineTokens("{{online:row:5:size}}", SEEDED)).toThrow(/online:row:5:size/);
  });

  it("largest, smallest and the entrant cap (the cap is a limit of its own: 256 is off sale but the doors still hold it)", () => {
    expect(resolveOnlineTokens("up to {{online:largest}} players; from {{online:smallest}}; holds {{online:cap}}")).toBe("up to 128 players; from 16; holds 256");
  });

  it("renders several tokens in one text, and the same token twice, and leaves plain text alone", () => {
    expect(resolveOnlineTokens("| {{online:row:2:size}} | {{online:row:2:price}} | {{online:row:2:price}} |", SEEDED)).toBe("| 32 | 4 | 4 |");
    expect(resolveOnlineTokens("No tokens {here}.", SEEDED)).toBe("No tokens {here}.");
  });

  it("the camera price is double the plain price on every row (the help says the camera doubles it)", () => {
    let rows = 0;
    for (let row = 1; row <= 4; row += 1) {
      expect(Number(resolveOnlineTokens(`{{online:row:${row}:cameras}}`, SEEDED)), `row ${row}`).toBe(2 * Number(resolveOnlineTokens(`{{online:row:${row}:price}}`, SEEDED)));
      rows += 1;
    }
    expect(rows).toBe(4);
  });
});

describe("resolveOnlineTokens: the price is the plan table's rate (online_chess.credits_per_16), not a number of its own", () => {
  it("a different rate moves every price and camera price, and no size or round (a differential, so a rate typed into the code cannot pass)", () => {
    const at3 = matrixAt(3);
    for (let row = 1; row <= 4; row += 1) {
      const size = SPEC.size[row - 1]!;
      expect(resolveOnlineTokens(`{{online:row:${row}:price}}`, at3), `row ${row} price`).toBe(String((3 * size) / 16));
      expect(resolveOnlineTokens(`{{online:row:${row}:cameras}}`, at3), `row ${row} cameras`).toBe(String((6 * size) / 16));
      expect(resolveOnlineTokens(`{{online:row:${row}:size}}`, at3), `row ${row} size`).toBe(String(size));
      expect(resolveOnlineTokens(`{{online:row:${row}:rounds}}`, at3), `row ${row} rounds`).toBe(String(SPEC.rounds[row - 1]));
    }
  });

  it("without a plan table a price token stays as written, beside the figures that need none (the page then loads the table: hasHelpTokens)", () => {
    const text = "| {{online:row:2:size}} | {{online:row:2:rounds}} | {{online:row:2:price}} | {{online:row:2:cameras}} |";
    expect(resolveOnlineTokens(text)).toBe("| 32 | 7 | {{online:row:2:price}} | {{online:row:2:cameras}} |");
    expect(hasHelpTokens("{{online:row:2:price}}"), "a price token makes the page load the table").toBe(true);
    expect(hasHelpTokens("{{online:row:2:cameras}}")).toBe(true);
    expect(hasHelpTokens("{{online:row:2:size}} {{online:row:2:rounds}} {{online:largest}} {{online:cap}}"), "a figure that needs no table does not").toBe(false);
  });

  it("a plan table that cannot give one whole rate THROWS, naming the token and the feature (never a hole, never a guess)", () => {
    const BAD: [string, MatrixData][] = [
      ["no row at all", {}],
      ["a null cell", matrixAt(null)],
      ["zero", matrixAt(0)],
      ["a negative", matrixAt(-2)],
      ["a fraction", matrixAt(1.5)],
      ["above the largest rate", matrixAt(101)],
      ["two plans that disagree", { [ONLINE_RATE_FEATURE]: { community: cell(2), pro: cell(3) } }],
    ];
    for (const [why, matrix] of BAD) {
      expect(() => resolveOnlineTokens("{{online:row:1:price}}", matrix), why).toThrow(/online:row:1:price.*online_chess\.credits_per_16/);
      expect(() => onlineRateFrom(matrix, "{{t}}"), `${why} (the rate itself)`).toThrow(/online_chess\.credits_per_16/);
    }
    expect(BAD.length, "anti-vacuity: cases").toBe(7);
    // The size and the rounds need no rate: a table with no rate row still prints them.
    expect(resolveOnlineTokens("{{online:row:1:size}} {{online:row:1:rounds}}", {})).toBe("16 6");
  });

  it("a plan with no row (the Event Pass: it falls through to the plan's) does not disagree with the plans that have one", () => {
    expect(onlineRateFrom(matrixAt(SPEC_RATE, ["community", "pro"]), "{{t}}")).toBe(SPEC_RATE);
    expect(onlineRateFrom(matrixAt(SPEC_RATE, ["pro"]), "{{t}}")).toBe(SPEC_RATE);
  });
});

describe("resolveOnlineTokens: a near miss throws, naming the token", () => {
  const BAD = [
    "{{online:row:0:size}}",
    "{{online:row:5:size}}",
    "{{online:row:1:colour}}",
    "{{online:row:1}}",
    "{{online:row:x:size}}",
    "{{online:}}",
    "{{online:biggest}}",
    "{{ online:largest}}",
    "{{online:Largest}}",
    "x {{online:row:1:size} y",
    "{{online:cap:1}}",
    "{{online:Cap}}",
  ];
  it.each(BAD)("%s", (text) => {
    expect(() => resolveOnlineTokens(text, SEEDED)).toThrow(/online/);
    expect(() => resolveOnlineTokens(text), "and with no plan table").toThrow(/online/);
  });
  it("(the cases are real: there are some, and each one is something a writer might type)", () => {
    expect(BAD.length).toBeGreaterThan(8);
  });
});

describe("the chess help page's Online Chess section", () => {
  const article = allHelpArticles().get("sports/chess")!;
  const HEADING = "## Online Chess: sizes and credits";
  const section = (() => {
    const start = article.markdown.indexOf(HEADING);
    if (start === -1) return "";
    const next = article.markdown.indexOf("\n## ", start + HEADING.length);
    return article.markdown.slice(start, next === -1 ? undefined : next);
  })();

  it("the section exists (a missing section would let every check below pass on an empty string)", () => {
    expect(section.length, "the section's text").toBeGreaterThan(500);
  });

  it("types no number: every figure in the section is a token (or 'round 1')", () => {
    const stripped = section.replace(/\{\{(?:online|plan):[^}]*\}\}/g, "").replace(/\bround 1\b/gi, "").replace(/\bRound 1\b/g, "");
    const lines = section.split("\n").filter((l) => l.trim() !== "");
    const tokens = section.match(/\{\{(?:online|plan):[^}]*\}\}/g) ?? [];
    const typed = stripped.split("\n").filter((l) => /\d/.test(l));
    expect(lines.length, "anti-vacuity: lines scanned").toBeGreaterThan(10);
    expect(tokens.length, "anti-vacuity: tokens in the section (a 4-row, 4-column table at least, and the rate)").toBeGreaterThanOrEqual(17);
    expect(typed, "lines that type a digit").toEqual([]);
  });

  it("the sentence naming the largest size takes its rounds from the LAST row (a row index typed too low would print a smaller size's rounds)", () => {
    const m = /largest size is \{\{online:largest\}\} players, and it includes up to \{\{online:row:(\d+):rounds\}\} Swiss rounds/.exec(section);
    expect(m, "the sentence is on the page").not.toBeNull();
    expect(Number(m![1]), "its row is the last of the table").toBe(ONLINE_SIZES.length);
  });

  it("the section prints the plan table's rate, and a page with a price loads the table (so the price cannot go unresolved)", () => {
    expect(section, "the rate sentence").toContain("{{plan:online_chess.credits_per_16:pro}}");
    expect(hasHelpTokens(article.markdown), "the chess page loads the plan table").toBe(true);
  });

  it("the price table has one row per size on sale, every cell from the leaf and the plan table's rate", async () => {
    const { html } = await renderHelpArticle(article, async () => SEEDED);
    expect(html, "no token survives rendering").not.toMatch(/\{\{/);
    const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
      .map((m) => [...m[1]!.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1]!.replace(/<[^>]+>/g, "").trim()))
      .filter((cells) => cells.length === 4 && /^\d+$/.test(cells[0]!));
    expect(rows, "the table's data rows").toHaveLength(SPEC.size.length);
    rows.forEach((cells, i) => {
      expect(cells, `row ${i + 1}`).toEqual([SPEC.size[i], SPEC.rounds[i], SPEC.price[i], SPEC.cameras[i]].map(String));
    });
  });

  it("says the things an organiser has to know: Swiss and knockout only, change before the first Online Chess round, what a refund returns, nothing for players", () => {
    const text = helpPlainText(section);
    for (const phrase of [
      /Swiss and knockout/,
      // P8: the package is paid and frozen at the first ONLINE open, whatever its number (round 1 may be scored by hand) - fix round 4.
      /before the first Online Chess round/i,
      /refund/i,
      /league|group/i,
      /Seazn credits/,
      /Fair.play camera/, // helpPlainText turns a hyphen into a space
      /Players, up to/,
    ]) expect(text, String(phrase)).toMatch(phrase);
    // ...and never names round 1 as the moment the package is paid or fixed (the first online open can be round 2).
    expect(text, "no round number as the money moment").not.toMatch(/(?:before|until|after) round 1|round 1 (?:opens|cannot open|can't open)/i);
    expect(section, "no 'External Play' to an organiser").not.toMatch(/external[ -]play/i);
  });

  it("Pay and open: says what a refused open charges (nothing) with refusals the open really answers, and that a board waiting on a Lichess link does NOT stop it", () => {
    const text = helpPlainText(section);
    // The product's own words, read from its dictionary: the receipt promises a free re-open (the help repeats it), and the two refusals
    // the help names are real answers of the open (open-round.ts: division_not_started, not_paired).
    expect(en["onlineChess.receipt.noInvitable"], "the receipt's own promise").toMatch(/re-open the round for free/i);
    expect(en["externalPlay.openRound.divisionNotStarted"], "a refusal the open answers").toMatch(/Start the division/);
    expect(en["externalPlay.openRound.notPaired"], "a refusal the open answers").toMatch(/Pair every board/);
    expect(text, "a refused open charges nothing, and names real refusals").toMatch(/cannot open[^.]*division has not been started[^.]*not paired[^.]*nothing is charged/i);
    expect(text, "a board waiting on a link does not stop the open").toMatch(/has not linked Lichess does not stop the open: you pay, the round opens for the other boards, and that board waits/);
    expect(text, "the free re-open").toMatch(/open the round again for free once they link/i);
    // The false claim this replaced: a board waiting on a Lichess link is NOT a refusal.
    expect(text, "a link-waiting board is not listed as a refusal").not.toMatch(/cannot open[^.]*(?:waiting on a|Lichess link)[^.]*nothing is charged/i);
  });

  it("every bold label in the section is a string the product shows (the English dictionary's, placeholders as wildcards)", () => {
    const values = Object.values(en as Record<string, string>).filter((v) => typeof v === "string");
    // A label is a whole string, or the start of one (a quoted line that leaves out its figures: "Online Chess not paid." begins the amber
    // line "Online Chess not paid. {held} registered, ..."). Never a fragment from the middle of a string.
    const shown = (label: string): boolean => values.some((v) => {
      if (v === label || v.startsWith(`${label} `) || v.startsWith(`${label}: `) || v.startsWith(`${label}.`)) return true;
      if (!v.includes("{")) return false;
      // A string that is all placeholders ("{label}") would match any label: only strings with real words of their own count.
      if (v.replace(/\{\w+\}/g, "").trim().length < 8) return false;
      const re = new RegExp(`^${v.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, ".+")}$`);
      return re.test(label);
    });
    const labels = [...section.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]!).filter((l) => !/^(Example|Note)\b/.test(l));
    expect(labels.length, "anti-vacuity: bold labels checked").toBeGreaterThanOrEqual(5);
    const unknown = labels.filter((l) => !shown(l.replace(/[.,;:]$/, "")));
    expect(unknown, "bold text that is not on any screen").toEqual([]);
  });
});

describe("the Seazn credits page (billing/match-credits.md) says Online Chess spends them too", () => {
  const text = readFileSync(join(__dirname, "..", "..", "..", "content", "help", "billing", "match-credits.md"), "utf8");
  it("names Online Chess, links to the chess page, and no longer says credits are only for streaming", () => {
    expect(text).toMatch(/Online Chess/);
    expect(text).toMatch(/\]\(\/help\/sports\/chess/);
    expect(text, "the title is the Seazn credits page, not 'for streaming'").not.toMatch(/^title:.*for streaming/m);
    expect(text, "the credits history rows an organiser will see").toMatch(/Online Chess: /);
    expect(text, "it has its own section for Online Chess").toMatch(/^## Online Chess/m);
    expect(text, "and says it is one balance for streams and chess").toMatch(/one balance/);
  });
});
