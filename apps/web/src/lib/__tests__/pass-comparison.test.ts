// The upgrade page's comparison table (spec D10 — "naming real limits").
//
// The page it replaced quoted its limits from the dictionary, and one of them
// was flatly wrong: `upgrade.includes.entrants` promised "32 entrants per
// division (Free: 16)" while the live matrix said something else. The offer undersold itself by half and libelled the free
// plan, in four languages, and no test could notice because the claim and the
// grant lived in different systems.
//
// Two halves here. The pure half pins how a cell is rendered — the difference
// between a missing NUMBER row (no ceiling was configured: unlimited) and a
// missing FLAG row (nobody granted it: off) is the whole reason `compareCell`
// takes a kind. The DB-backed half pins the SHAPE of today's matrix, so a key
// that quietly loses its row cannot slip onto the page as "Unlimited".
//
// Real Postgres required for the second half; skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "@/lib/db";
import {
  PASS_COMPARE_FEATURES,
  PASS_COMPARE_ROWS,
  compareCell,
  passOutgrowsPro,
  rowCovers,
} from "@/lib/pass-comparison";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe("compareCell", () => {
  it("prints an integer limit as itself", () => {
    expect(compareCell("number", { bool: null, int: 64 })).toEqual({ type: "value", text: "64" });
  });

  it("prints the card fee, stored in basis points, as a percentage with its sign", () => {
    // [bps, the text]: each worked by hand (bps / 100). 250 is the pass's rate, which a whole-percent column could not say.
    const CASES: [number, string][] = [[500, "5%"], [300, "3%"], [250, "2.5%"], [125, "1.25%"]];
    for (const [int, text] of CASES) expect(compareCell("fee", { bool: null, int }), `${int} bps`).toEqual({ type: "value", text });
    // The viewer's locale writes the percent its own way (the cards' templates say "2,5 %" in French): the comma, and a space before
    // the sign in French and Spanish, none in Dutch. `\s` matches the narrow and the no-break space the formatter uses.
    const LOCALE_TEXT: [string, RegExp][] = [["fr", /^2,5\s%$/], ["es", /^2,5\s%$/], ["nl", /^2,5%$/], ["en", /^2\.5%$/]];
    for (const [locale, pattern] of LOCALE_TEXT) {
      const cellText = compareCell("fee", { bool: null, int: 250 }, locale);
      expect(cellText.type, locale).toBe("value");
      expect((cellText as { text: string }).text, locale).toMatch(pattern);
    }
    expect(LOCALE_TEXT.length, "anti-vacuity: four locales").toBe(4);
  });

  it("reads a stored NULL numeric cap as unlimited, and a MISSING row as a dash (never as a promise)", () => {
    // `getLimit` reads a null int_value as "no ceiling configured": a stored NULL is Pro's unlimited divisions, and rendering a blank
    // there would tell a buyer the plan offers least in a row where it offers most. A MISSING row is the other state (F2-2, one meaning
    // per state): the table did not load it, which is a data fault, so it reads as a dash instead of quietly passing as "Unlimited".
    expect(compareCell("number", { bool: null, int: null })).toEqual({ type: "unlimited" });
    expect(compareCell("number", undefined)).toEqual({ type: "missing" });
    expect(compareCell("number", { bool: null, int: 25 })).toEqual({ type: "value", text: "25" });
  });

  it("reads a NULL ENTRANTS cell as the format's maximum, never as Unlimited, and a MISSING row as a dash (V577: Pro and the pass hold NULL)", () => {
    // The entrants cap NULL means "no plan cap, the format's own ceiling applies" (a 32-team bracket is 32 whatever the plan). It is not
    // "unlimited": the same NULL on the divisions row is. F1's pricing matrix says "Format maximum"; the upgrade page must say it too.
    expect(compareCell("entrants", { bool: null, int: null })).toEqual({ type: "formatMax" });
    // A MISSING row is a data fault, not "no cap": it reads as a dash (F2-2), so the two states never share a word.
    expect(compareCell("entrants", undefined)).toEqual({ type: "missing" });
    expect(compareCell("entrants", undefined)).not.toEqual(compareCell("entrants", { bool: null, int: null }));
    // The positive pair: a finite entrants cap is still its number, and every other numeric row still says unlimited for NULL.
    expect(compareCell("entrants", { bool: null, int: 32 })).toEqual({ type: "value", text: "32" });
    expect(compareCell("number", { bool: null, int: null })).toEqual({ type: "unlimited" });
    // Only the entrants row carries the entrants kind: a second row given it would print "Format maximum" for a cap that is not one.
    const entrantsRows = PASS_COMPARE_ROWS.filter((r) => r.kind === "entrants");
    expect(entrantsRows.map((r) => r.features[0])).toEqual(["entrants.per_division.max"]);
    expect(PASS_COMPARE_ROWS.filter((r) => r.features[0] === "entrants.per_division.max").every((r) => r.kind === "entrants")).toBe(true);
  });

  it("reads a missing flag row as off", () => {
    // Absence is the opposite claim for a boolean: a feature nobody granted is
    // not granted. Sharing one rule across both kinds would either hide Pro's
    // unlimited divisions or promise every plan every feature.
    expect(compareCell("flag", undefined)).toEqual({ type: "no" });
    expect(compareCell("flag", { bool: false, int: null })).toEqual({ type: "no" });
    expect(compareCell("flag", { bool: true, int: null })).toEqual({ type: "yes" });
  });

  it("never renders an unknown fee as a promise", () => {
    // "Unlimited platform fee" is not a thing, and a blank fee cell would read
    // as free. An unreadable rate says nothing at all.
    expect(compareCell("fee", undefined)).toEqual({ type: "no" });
    expect(compareCell("fee", { bool: null, int: null })).toEqual({ type: "no" });
    // …and a value that is no rate (above the whole fee, a fraction) is just as unknown.
    expect(compareCell("fee", { bool: null, int: 10_001 })).toEqual({ type: "no" });
    expect(compareCell("fee", { bool: null, int: 2.5 })).toEqual({ type: "no" });
    // 0 is no rate either: a checkout refuses it, so the table must not promise "0%".
    expect(compareCell("fee", { bool: null, int: 0 })).toEqual({ type: "no" });
  });
});

describe("the entrants word", () => {
  it("is the pricing matrix's own \"Format maximum\" in each of the four locales (one phrase for one fact)", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const read = (ns: string) => JSON.parse(readFileSync(join(process.cwd(), "src/dictionaries", locale, `${ns}.json`), "utf8")) as Record<string, string>;
      const marketing = read("marketing")["pricing.matrix.formatMax"];
      const ui = read("ui")["upgrade.compare.formatMax"];
      expect(marketing, `${locale}: premise, the matrix has the phrase`).toBeTruthy();
      expect(ui, `${locale}: the upgrade table has it`).toBe(marketing);
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });
});

// Plan limits C7: the slideshow and the court screens are on every plan, so the table says so with two rows no entitlement backs, and
// the old "Realtime scoreboard and slideshow" row (a dash for Free, which was false: the slideshow runs on Community) becomes the third
// of three. `screens-every-plan.test.ts` holds the two ticks from the product's side; this holds the table's shape and its words.
describe("the screens rows", () => {
  const ORDER = ["upgrade.limit.slideshow", "upgrade.limit.courtScreens", "upgrade.limit.realtime", "upgrade.limit.realtime.scores"];
  const rowOf = (labelKey: string) => PASS_COMPARE_ROWS.find((r) => r.labelKey === labelKey);

  it("an every-plan row is a tick whatever the table says, even for a plan with no row at all", () => {
    expect(compareCell("everyPlan", undefined)).toEqual({ type: "yes" });
    expect(compareCell("everyPlan", { bool: false, int: null })).toEqual({ type: "yes" });
    // The pair: a flag row still follows its cell.
    expect(compareCell("flag", { bool: false, int: null })).toEqual({ type: "no" });
  });

  it("lists slideshow, court screens, how instantly the screens update, then the live scores, side by side, in that order", () => {
    const at = ORDER.map((k) => PASS_COMPARE_ROWS.findIndex((r) => r.labelKey === k));
    expect(at.every((i) => i >= 0), "all four rows exist").toBe(true);
    expect(at, "adjacent and in order").toEqual([at[0]!, at[0]! + 1, at[0]! + 2, at[0]! + 3]);
    expect(ORDER.map((k) => rowOf(k)!.kind)).toEqual(["everyPlan", "everyPlan", "flag", "flag"]);
    // The two every-plan rows read no entitlement; the last two read the SAME `realtime` row and each says what a plan without it still gets.
    expect(rowOf(ORDER[0]!)!.features).toEqual([]);
    expect(rowOf(ORDER[1]!)!.features).toEqual([]);
    expect(rowOf(ORDER[2]!)!.features).toEqual(["realtime"]);
    expect(rowOf(ORDER[3]!)!.features).toEqual(["realtime"]);
    expect(rowOf(ORDER[2]!)!.noteKey).toBe("upgrade.limit.realtime.note");
    expect(rowOf(ORDER[3]!)!.noteKey).toBe("upgrade.limit.realtime.scores.note");
    expect(rowOf(ORDER[0]!)!.noteKey, "only the realtime rows carry a note").toBeUndefined();
  });

  it("the two realtime rows tick and dash together, from one cell, for every plan the table has", () => {
    let checked = 0;
    for (const cell of [undefined, { bool: false, int: null }, { bool: true, int: null }] as const) {
      const [screens, scores] = [ORDER[2]!, ORDER[3]!].map((k) => compareCell(rowOf(k)!.kind, cell));
      expect(scores, `the same answer for ${JSON.stringify(cell)}`).toEqual(screens);
      checked++;
    }
    expect(compareCell("flag", { bool: false, int: null }), "premise: a dash is what a false cell prints").toEqual({ type: "no" });
    expect(checked, "anti-vacuity: absent, false and true").toBe(3);
  });

  it("does not file `realtime` with the slideshow any more: no row is both", () => {
    for (const locale of ["en", "es", "fr", "nl"]) {
      const ui = JSON.parse(readFileSync(join(process.cwd(), "src/dictionaries", locale, "ui.json"), "utf8")) as Record<string, string>;
      expect(ui["upgrade.limit.realtime"], `${locale}: the realtime row names the screens`).toBeTruthy();
      expect(ui["upgrade.limit.realtime"]!.toLowerCase(), `${locale}: and not the slideshow, which every plan has`).not.toMatch(/slideshow|presentaci|diaporama|diavoorstelling/);
      expect(ui["upgrade.limit.realtime.scores"], `${locale}: the live-scores row exists`).toBeTruthy();
      expect(ui["upgrade.limit.realtime.scores"], `${locale}: and is not the screens row said twice`).not.toBe(ui["upgrade.limit.realtime"]);
    }
  });

  it("says each row in the pricing table's own words, in the four locales (one phrase for one fact)", () => {
    const PAIRS: [string, string][] = [
      ["upgrade.limit.slideshow", "pricing.matrix.screens.slideshow"],
      ["upgrade.limit.courtScreens", "pricing.matrix.screens.court"],
      ["upgrade.limit.realtime", "pricing.matrix.realtime"],
      ["upgrade.limit.realtime.note", "pricing.matrix.realtime.note"],
      ["upgrade.limit.realtime.scores", "pricing.matrix.realtime.scores"],
      ["upgrade.limit.realtime.scores.note", "pricing.matrix.realtime.scores.note"],
    ];
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const read = (ns: string) => JSON.parse(readFileSync(join(process.cwd(), "src/dictionaries", locale, `${ns}.json`), "utf8")) as Record<string, string>;
      const ui = read("ui");
      const marketing = read("marketing");
      for (const [uiKey, marketingKey] of PAIRS) {
        expect(marketing[marketingKey], `${locale}: ${marketingKey} exists`).toBeTruthy();
        expect(ui[uiKey], `${locale}: ${uiKey} is ${marketingKey}`).toBe(marketing[marketingKey]);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: six strings in four locales").toBe(24);
  });
});

describe("rowCovers", () => {
  it("matches a ceiling key to the row that describes it", () => {
    const formats = PASS_COMPARE_ROWS.find((r) => r.labelKey === "upgrade.limit.formats")!;
    // One line to a reader, two keys to the resolver — a ceiling arriving on
    // either must light the same row.
    expect(rowCovers(formats, "formats.advanced")).toBe(true);
    expect(rowCovers(formats, "formats.double_elim")).toBe(true);
    expect(rowCovers(formats, "realtime")).toBe(false);
  });

  it("lights nothing when no feature key came in", () => {
    expect(rowCovers(PASS_COMPARE_ROWS[0], null)).toBe(false);
  });
});

describe.skipIf(!HAS_DB)("the table's rows against the live matrix", () => {
  const cells = async () => {
    const rows = await sql<
      { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[]
    >`
      select plan_key, feature_key, bool_value, int_value
      from plan_entitlements
      where plan_key in ('community', 'event_pass', 'pro')
        and feature_key in ${sql(PASS_COMPARE_FEATURES)}`;
    expect(rows.length).toBeGreaterThan(0);
    return new Map(rows.map((r) => [`${r.plan_key}|${r.feature_key}`, r]));
  };

  it("reports a figure for every plan/row pair the matrix defines", async () => {
    // The guard against silent drift: if a row loses its entry the table would
    // start printing "Unlimited" for a plan that grants nothing.
    const seen = await cells();
    // The every-plan rows (the slideshow and the court screens) read no entitlement: they are not in this check, and they are only
    // those two (a row that leaves it by being given `kind: "everyPlan"` is a decision, named here).
    const entitled = PASS_COMPARE_ROWS.filter((r) => r.kind !== "everyPlan");
    expect(PASS_COMPARE_ROWS.filter((r) => r.kind === "everyPlan").map((r) => r.labelKey)).toEqual(["upgrade.limit.slideshow", "upgrade.limit.courtScreens"]);
    expect(entitled.length, "anti-vacuity: the entitled rows were read").toBeGreaterThan(5);
    for (const row of entitled) {
      for (const plan of ["community", "event_pass", "pro"]) {
        const key = `${plan}|${row.features[0]}`;
        expect(seen.has(key), `${key} has no plan_entitlements row`).toBe(true);
      }
    }
  });

  it("renders every numeric cell from the row the matrix actually holds", async () => {
    // Until V393 Pro's `divisions.per_competition.max` was a present-but-null
    // "no ceiling" row and this case pinned the unlimited branch from the DB.
    // V393 gave Pro a finite 20, so no cell this table renders is unlimited any
    // more — the branch is pinned by the pure `compareCell` case above, and
    // what the live matrix can still prove is that each numeric cell prints the
    // number the row holds rather than a blank.
    const seen = await cells();
    for (const plan of ["community", "event_pass", "pro"]) {
      const cap = seen.get(`${plan}|divisions.per_competition.max`);
      expect(cap, `${plan} divisions row`).toBeDefined();
      expect(cap!.int_value, `${plan} divisions must be a finite ceiling`).toBeTypeOf("number");
      expect(compareCell("number", { bool: cap!.bool_value, int: cap!.int_value })).toEqual({
        type: "value",
        text: String(cap!.int_value),
      });
    }
  });

  it("only claims the pass improves on Community where the matrix says so", async () => {
    // Every row on this table exists to justify $29. A row where the pass
    // equals Community is padding on a price page, and the entrants row was
    // exactly that lie in reverse.
    const seen = await cells();
    // The two every-plan rows say the opposite on purpose ("you do not need the pass for this"), so the pass-improves rule is not theirs.
    for (const row of PASS_COMPARE_ROWS.filter((r) => r.kind !== "everyPlan")) {
      const free = seen.get(`community|${row.features[0]}`);
      const pass = seen.get(`event_pass|${row.features[0]}`);
      expect(pass, `${row.features[0]} has no event_pass row`).toBeDefined();
      const differs =
        free?.bool_value !== pass?.bool_value || free?.int_value !== pass?.int_value;
      expect(differs, `${row.labelKey} shows the same thing on Free and the pass`).toBe(true);
    }
  });

  it("still names the share loop V396 put back behind the pass", async () => {
    // The row this table lost and had to be given back.
    //
    // V393 retired `dashboard.player_profiles` from the table on a true
    // premise — community had caught up, so the row showed the same tick on
    // both sides. V396 (owner ruling 2026-09-03) REVERSED that: the three
    // share loops became paid on Free again while both pass rungs kept them.
    // `lib/pass-features.ts` re-entered the key into `PASS_LIFTED_FEATURES` in
    // that same wave, and this table did not follow — so for a wave the
    // comparison a buyer reads to justify $29 was silent about one of the
    // things the $29 buys, and the paywall was offering a pass for a key the
    // comparison never mentioned.
    //
    // Nothing above could see it. Every rule in this block iterates
    // `PASS_COMPARE_ROWS`, so a row that is ABSENT is absent from the check
    // too — the omission is invisible to a guard shaped as "each row I have is
    // honest". This is the missing direction: a grant the pass really lifts
    // must have a row.
    //
    // Both halves are read from the live matrix rather than asserted on faith.
    // If community ever catches up for real, this fails and the row should
    // leave a SECOND time — which is the outcome we want, because the same
    // reasoning that removed it in V393 was sound on the matrix of the day.
    const [free] = await sql<{ bool_value: boolean | null }[]>`
      select bool_value from plan_entitlements
       where plan_key = 'community' and feature_key = 'dashboard.player_profiles'`;
    const [pass] = await sql<{ bool_value: boolean | null }[]>`
      select bool_value from plan_entitlements
       where plan_key = 'event_pass' and feature_key = 'dashboard.player_profiles'`;
    expect(free?.bool_value, "community must still be DENIED player profiles").toBe(false);
    expect(pass?.bool_value, "the pass must still GRANT player profiles").toBe(true);

    const row = PASS_COMPARE_ROWS.find((r) => r.features.includes("dashboard.player_profiles"));
    expect(row, "the pass comparison has no public-player-profiles row").toBeDefined();
    expect(row!.kind, "a grant is a flag, not a figure").toBe("flag");
    // The label has to exist for the page to render it; it survived V393's
    // removal in all four dictionaries precisely so this restore is copy-free.
    expect(row!.labelKey).toBe("upgrade.limit.profiles");
  });

  it("renders each live entrants cell as its number (the owner's 16, 64 and 128), and a NULL cell as the format's maximum (both branches run)", async () => {
    // Every live cell is read from `plan_entitlements`; the figures are the owner's decision of 2026-12-13, typed once in `decided`. Since that
    // decision no live cell is NULL, so the format-maximum branch has no live witness: a fixture cell drives it, and the count says both ran.
    const decided: Record<string, number> = { community: 16, event_pass: 128, pro: 64 };
    const seen = await cells();
    let numbers = 0;
    let formatMax = 0;
    for (const plan of Object.keys(decided)) {
      const row = seen.get(`${plan}|entrants.per_division.max`);
      expect(row, `${plan} has an entrants row`).toBeDefined();
      expect(row!.int_value, `${plan}: the owner's figure`).toBe(decided[plan]);
      const cell = compareCell("entrants", { bool: row!.bool_value, int: row!.int_value });
      expect(cell, `${plan}: ${row!.int_value}`).toEqual({ type: "value", text: String(decided[plan]) });
      numbers++;
    }
    // The NULL branch: a cell nobody set reads as the format's own maximum, never as "unlimited" or an empty cell.
    const nullCell = compareCell("entrants", { bool: null, int: null });
    expect(nullCell, "a NULL cell").toEqual({ type: "formatMax" });
    formatMax++;
    expect(numbers, "every live plan has a finite entrants cap").toBe(3);
    expect(formatMax, "the NULL branch ran").toBe(1);
  });

  it("keeps the entrants row honest — the claim this table was built to fix", async () => {
    // The dictionary said "32 entrants per division (Free: 16)" while the matrix said otherwise. The table now reads the
    // matrix; what must hold is the SHAPE the row relies on, with every figure read from the cells and none typed here:
    // Community has a finite ceiling, and the pass lifts it (a higher number, or no plan ceiling at all: NULL).
    const seen = await cells();
    const free = seen.get("community|entrants.per_division.max");
    const pass = seen.get("event_pass|entrants.per_division.max");
    expect(free, "community has an entrants row").toBeDefined();
    expect(pass, "the pass has an entrants row").toBeDefined();
    expect(free!.int_value, "community's entrants ceiling is finite").toBeTypeOf("number");
    expect(pass!.int_value === null || pass!.int_value > free!.int_value!, "the pass lifts it").toBe(true);
    expect(seen.has("pro|entrants.per_division.max"), "pro has an entrants row").toBe(true);
  });
});

// The sentence "An Event Pass is built for one big event: more divisions and bigger draws than Pro" (owner-approved 2026-12-13) is on the
// pricing page and in the pass help page. It is true only while the pass holds more of both than Pro does; `passOutgrowsPro` is the page's guard.
describe("passOutgrowsPro", () => {
  const base = { passDivisions: 15, proDivisions: 10, passEntrants: 128, proEntrants: 64 };
  it("is yes when the pass holds more divisions and more places than Pro, and no when either is level or lower (each side moved alone)", () => {
    expect(passOutgrowsPro(base)).toBe(true);
    const cases: [string, Partial<typeof base>][] = [
      ["divisions level", { passDivisions: 10 }],
      ["divisions lower", { passDivisions: 9 }],
      ["places level", { passEntrants: 64 }],
      ["places lower", { passEntrants: 63 }],
    ];
    for (const [name, change] of cases) expect(passOutgrowsPro({ ...base, ...change }), name).toBe(false);
    expect(cases.length, "anti-vacuity: every way to lose the claim was driven").toBe(4);
  });
  it("is no for a cell that is not a whole number: a missing row, the NULL that means the format's own maximum, a fraction", () => {
    const cases: [string, Partial<Record<keyof typeof base, number | null | undefined>>][] = [
      ["pass divisions missing", { passDivisions: undefined }],
      ["pro divisions NULL", { proDivisions: null }],
      ["pass places NULL", { passEntrants: null }],
      ["pro places NULL", { proEntrants: null }],
      ["pass places a fraction", { passEntrants: 128.5 }],
    ];
    for (const [name, change] of cases) expect(passOutgrowsPro({ ...base, ...change } as typeof base), name).toBe(false);
    expect(cases.length).toBe(5);
  });
});

describe.skipIf(!HAS_DB)("the pass is bigger than Pro on the live catalogue, so the sentence that says so is true", () => {
  it("reads the four cells the pricing page reads: more divisions and more places per division with a pass than on Pro", async () => {
    const rows = await sql<{ plan_key: string; feature_key: string; int_value: number | null }[]>`
      select plan_key, feature_key, int_value from plan_entitlements
      where plan_key in ('event_pass', 'pro') and feature_key in ('divisions.per_competition.max', 'entrants.per_division.max')`;
    expect(rows.length, "anti-vacuity: both plans state both keys").toBe(4);
    const at = (plan: string, key: string) => rows.find((r) => r.plan_key === plan && r.feature_key === key)?.int_value;
    expect(
      passOutgrowsPro({
        passDivisions: at("event_pass", "divisions.per_competition.max"),
        proDivisions: at("pro", "divisions.per_competition.max"),
        passEntrants: at("event_pass", "entrants.per_division.max"),
        proEntrants: at("pro", "entrants.per_division.max"),
      }),
    ).toBe(true);
  });
});
