// The pricing table renders from plan_entitlements — these pin the pivot:
// ints/∞, bool ticks, pass-column fallback to community (the resolver's
// fall-through), and the folded entry-fee cell, across every PRICING_PLAN_KEYS
// column + the ENTITLEMENT_DOMAINS sections.
//
// Entitlements v18 (V393): the `pro_plus` column is GONE, and owner decision
// 2026-09-05 took `event_pass_l` off sale, so `PRICING_PLAN_KEYS` is three wide
// (community / event_pass / pro). A column is a plan a reader can buy (the
// Contact-us strip below the table is not one), and a rung nobody can buy is not one either — this table's whole job is to help a
// reader CHOOSE, and a column for an offer that has no checkout is a choice
// that cannot be taken.
import { afterAll, describe, expect, it } from "vitest";
import {
  buildPricingSections as buildSections,
  PRICING_PLAN_KEYS,
  PRICING_COLUMN_LABEL_KEY,
  sectionsForColumns,
  type MatrixData,
  type PricingPlanKey,
  type PricingRow,
  type PricingSection,
} from "@/lib/pricing-matrix";
import { ALL_PLAN_KEYS, LEGACY_PLAN_KEYS, PASS_KEYS, RETIRED_PASS_KEYS } from "@/lib/currency";
import { ENTITLEMENT_DOMAINS } from "@/lib/entitlement-domains";
import { featurePlan } from "@/lib/feature-copy";
import { sql } from "@/lib/db";
import { streamCost } from "@/server/relay/domain/stream-cost";
import { v577Matrix, v577Row } from "./_v577-plan-rows";
import type { Dict, Locale } from "@/lib/i18n-constants";
import enMarketing from "@/dictionaries/en/marketing.json";
import esMarketing from "@/dictionaries/es/marketing.json";
import frMarketing from "@/dictionaries/fr/marketing.json";
import nlMarketing from "@/dictionaries/nl/marketing.json";

// The builder says words for a few rows (what a stream costs, what a credit is worth), so it is asked in a language and a currency. This
// file is about the PIVOT, not those words (`pricing-matrix-stream-rows.test.ts` owns them): every call here asks in English, USD, unless
// a test names a locale (the fees row's percent is the one that reads it).
const MARKETING: Record<string, Dict> = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as unknown as Record<string, Dict>;
/** What one paid own-channel match costs, in the dictionary's English: the number is the engine's `streamCost`, the singular or plural the dictionary's. */
const PER_MATCH = (() => {
  const n = streamCost("own_channel", { ownChannelFree: false }).credits;
  const key = `pricing.matrix.streaming.own_channel_free.perMatch.${new Intl.PluralRules("en").select(n) === "one" ? "one" : "other"}`;
  return (enMarketing as unknown as Record<string, string>)[key]!.replace("{count}", String(n));
})();
const buildPricingSections = (data: MatrixData, locale: string = "en") =>
  buildSections(data, { locale: locale as Locale, dict: MARKETING[locale]!, currency: "usd" });

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

const cell = (int: number | null = null, bool: boolean | null = null) => ({
  int_value: int,
  bool_value: bool,
});

/**
 * Mirrors the real local-DB values for the rows under test, post-V393.
 *
 * A hand-typed fixture is right for this file — it is a test of the RENDERER
 * (formatting, fall-through, folding), and a fixture lets it run without a
 * database. But "mirrors the real values" was only ever a COMMENT, and V393
 * proved what that is worth: the fixture sat on V319's numbers, the renderer
 * tests stayed green, and every figure in them described a matrix that no
 * longer existed. `FIXTURE_MIRRORS_THE_LIVE_MATRIX` at the foot of this file
 * now enforces the claim against `plan_entitlements` whenever a DB is present.
 */
const DATA: MatrixData = {
  // No pass row, like competitions.max_active: a passed competition holds no public-dashboard slot.
  "dashboard.public.max": { community: cell(2), pro: cell(10) },
  "competitions.max_active": {
    // V393 (R6): community 10 -> 3; V577 (owner ruling 2026-12-06) -> 2. Still no pass row — a passed competition
    // leaves the ACTIVE COUNT (server/usecases/competitions.ts) instead of
    // raising the org-wide cap, which is why §2 writes the pass cells as "+1"
    // and the table renders prose there rather than a number.
    community: cell(2),
    pro: cell(null),
  },
  "divisions.per_competition.max": {
    community: cell(4),
    // Owner decision 2026-12-13 (plan-limits D8): Pro 10 (was 15), the pass 15 (was 25): still ABOVE Pro's (the pass beats Pro here).
    event_pass: cell(15),
    // V341: L lifts the division headroom to 20 — dormant, left as the seed has it (and now above the pass's own 15).
    event_pass_l: cell(20),
    pro: cell(10),
  },
  "entrants.per_division.max": {
    // Owner decision 2026-12-13 (plan-limits D8): Community 16, Pro 64, Event Pass 128 - every sold plan states a figure. A NULL cell would
    // still print "Format maximum" and never ∞ (design 2026-11-21 §3.2): the cases below drive that branch through a fixture of their own.
    community: cell(16),
    event_pass: cell(128),
    // V393: L's ∞ becomes a FINITE 512. Dormant, left as the seed has it.
    event_pass_l: cell(512),
    pro: cell(64),
  },
  "schedule.checkpoints.max": {
    // V393 gave BOTH pass rungs their own row (5), where they used to fall
    // through to community. Pro rose 5 -> 10.
    community: cell(2),
    event_pass: cell(5),
    event_pass_l: cell(5),
    pro: cell(10),
  },
  // V319 ungate (#253): manual officials are included on every plan.
  // officials.per_fixture.max is not rendered — V393 deleted the key outright.
  "officials.roles_multi": {
    community: cell(null, true),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  // V393: AI officials are GRANTED on both pass rungs. They used to be the
  // "honest differentiator" this file asserted the passes did NOT buy; the
  // pass is competition-scoped, so granting it there is scoped too (W2 T6
  // makes the officials gates resolve against the competition).
  "officials.auto": {
    community: cell(null, false),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  "officials.marks": {
    community: cell(null, true),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  // V310 (D18/D19/D20): charging entry fees is free for everyone; the pass and
  // the paid plans buy a CHEAPER cut, not the ability itself.
  "registration.paid": {
    community: cell(null, true),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  // V398 re-cut this ladder for the additive-fee model: community 8 -> 5, both
  // pass rungs 5 -> 4. Pro was already pure margin and did not
  // move. V526 (owner 2026-11-16): both pass rungs 4 -> 3.
  // The credit rows (V526's ladder). Both carry a pass row, a ONE-OFF amount paid when the pass is bought.
  "streaming.relay": { community: cell(null, true), event_pass: cell(null, true), pro: cell(null, true) },
  "streaming.credits.monthly": { community: cell(5), event_pass: cell(10), pro: cell(20) },
  // V577 gave the pass its own AI row (10): the purchase grants it (lib/pass-ai-credits.ts) and this cell prints it.
  "ai.credits.monthly": { community: cell(3), event_pass: cell(10), pro: cell(8) },
  // Basis points, the key a charge reads (V577): 5%, 2.5%, 3%.
  "registration.fee_bps": {
    community: cell(500),
    event_pass: cell(250),
    // Flat across rungs by decision (#294): L buys size, not a cheaper cut.
    event_pass_l: cell(250),
    pro: cell(300),
  },
  // W3-A (2026-09-06, V399): the per-division RECORD is free on every plan —
  // community caught up. Kept in the fixture (an all-true row still renders,
  // same precedent as formats.double_elim) rather than dropped.
  "stats.player": {
    community: cell(null, true),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  // W3-A: the NEW key for the split-off leverage half — the cross-division
  // CAREER ROLLUP. Carries forward exactly the cells `stats.player` held
  // before the split (V393: the pass lifts it, community stays denied).
  "stats.player.career": {
    community: cell(null, false),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  // The signed match audit trail download: every plan but Community has it (V393 gave both pass rungs their own row). Printed as a Scoring row
  // since 2026-12-14 (owner: "add both"), so its cells are fixture cells like every other row's.
  "scoring.audit_export": {
    community: cell(null, false),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  // V393 granted the public player card on COMMUNITY; V396 (W2 T15, owner
  // ruling 2026-09-03) took it back — it is one of the three share loops that
  // went paid — so it is once again the headline thing an Event Pass lifts.
  "dashboard.player_profiles": {
    community: cell(null, false),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  // Register caps render as NUMBERS, ∞ for unlimited — never a bare ✓/—.
  // V393: pro clubs 20 -> 25, teams 40 -> 100, squad ∞ -> 40. No pass rows on
  // any of the three (org-wide caps a competition-scoped pass can never lift),
  // so all three exercise the pass columns' fall-through to community.
  "clubs.max": {
    community: cell(5),
    pro: cell(25, true),
  },
  "teams.max": {
    // V577: community 8 -> 16 (saved teams, org-wide).
    community: cell(16),
    pro: cell(100, true),
  },
  "teams.squad_max": {
    // V393 DROPPED the pass rows here — they were 20, identical to community,
    // so they lifted nothing (design §2: "Pass rows (20 = Free) were no-ops
    // and are dropped"). V395 then raised community 20 -> 23, the engine's own
    // largest matchday squad (football 11 + 12 bench, icehockey 6 + 17).
    community: cell(23, true),
    pro: cell(40, true),
  },
  // Plan limits C7: the one `realtime` key the Screens section reads. Community false, the pass and Pro true (the live rows, held by the
  // mirror test at the foot of this file).
  realtime: {
    community: cell(null, false),
    event_pass: cell(null, true),
    event_pass_l: cell(null, true),
    pro: cell(null, true),
  },
  // W3 fix round 2, item 3: the one row where every purchasable-plan cell is
  // dashed. Values mirror the live matrix exactly (checked directly against
  // `entw3`'s plan_entitlements, 2026-09-06): denied on every self-serve plan,
  // granted by no plan: staff switch it on for one organisation, which is why it
  // is a staff-granted row below rather than a flat "no" with nowhere to send the reader.
  "api.write": {
    community: cell(null, false),
    pro: cell(null, false),
  },
  // Plan limits D7: the two streaming rows /pricing prints beside the free-streams row. Read out of V577's own inserts rather than typed,
  // so a figure in this fixture is the plan table's and not a second copy of it; the live-matrix mirror at the foot of this file holds
  // the same cells against `plan_entitlements`.
  ...v577Matrix(["streaming.own_channel_free", "streaming.courts_at_once.max"], ["community", "event_pass", "pro"]),
};

// Keys with NO pass row in the fixture above — competitions.max_active,
// clubs.max, teams.max, teams.squad_max — are deliberate: they exercise both
// rungs' fall-through to community, the resolver behaviour a fifth column
// silently rendering "—" would break.

describe("buildPricingSections — the /pricing pivot", () => {
  const sections = buildPricingSections(DATA);
  const allRows = sections.flatMap((s) => s.rows);
  const row = (labelKey: string) => allRows.find((r) => r.labelKey === labelKey)!;
  const cells = (labelKey: string) => row(labelKey).cells;
  /** A fixture cell as the table prints a count. The fixture is the INPUT (the parity test below ties it to the live table),
   *  so reading the expectation from it keeps the figure in one place, and never from the renderer. */
  const fixtureCount = (feature: string, plan: string): string => {
    const value = DATA[feature]?.[plan]?.int_value;
    expect(typeof value, `${feature}/${plan} must be a finite fixture cell for this expectation`).toBe("number");
    return String(value);
  };

  // The formats domain is the one /pricing prints as TWO sections (owner, 2026-12-14: Competition formats, then Standings and rules); /admin still
  // groups it as one. Every other domain is one section under its own slug, in domain order (the two sections' own rows are
  // pricing-matrix-format-rows.test.ts's).
  it("returns one section per ENTITLEMENT_DOMAINS entry, in domain order, the formats domain as two", () => {
    expect(sections).toHaveLength(11);
    expect(sections.map((s) => s.labelKey)).toEqual(
      ENTITLEMENT_DOMAINS.flatMap((d) =>
        (d.slug === "formats" ? ["formats", "standings"] : [d.slug]).map((slug) => `pricing.matrix.section.${slug}`),
      ),
    );
  });

  // The anti-gap guard. The bug this whole task exists to close was a table
  // whose shape allowed exactly ONE pass column, so a second rung had nowhere
  // to render and quietly inherited the first one's numbers. `cells` is keyed
  // by PRICING_PLAN_KEYS, so a plan added to that tuple without a value here
  // fails LOUDLY — naming the row and the plan — instead of vanishing.
  it("gives every row a non-empty cell for every PRICING_PLAN_KEYS column", () => {
    for (const r of allRows) {
      for (const plan of PRICING_PLAN_KEYS) {
        expect(r.cells[plan], `${r.labelKey} / ${plan}`).toBeTruthy();
      }
      expect(Object.keys(r.cells).sort().join(","), r.labelKey).toBe(
        [...PRICING_PLAN_KEYS].sort().join(","),
      );
    }
  });

  // The columns are the PURCHASABLE offers, and nothing else. Enumerated
  // against the authority in lib/currency.ts rather than typed here, so this
  // asks the same question the page does instead of restating today's answer.
  it("is every purchasable plan — no retired rung and no legacy row", () => {
    // The positive half first: this table must not quietly lose a column.
    expect([...PRICING_PLAN_KEYS]).toEqual(
      ALL_PLAN_KEYS.filter(
        (k) =>
          !(LEGACY_PLAN_KEYS as readonly string[]).includes(k) && !(RETIRED_PASS_KEYS as readonly string[]).includes(k),
      ),
    );
    expect(PRICING_PLAN_KEYS).toContain("community");
    expect(PRICING_PLAN_KEYS).toContain("pro");
    for (const sold of PASS_KEYS) expect(PRICING_PLAN_KEYS).toContain(sold);
    // …then the negative, which is what the change is for.
    for (const retired of RETIRED_PASS_KEYS) {
      expect(PRICING_PLAN_KEYS, `${retired} is not sold`).not.toContain(retired);
    }
    // Anti-vacuity: the retired rung is a REAL plan row (kept until the contract migration), so the exclusion above is a filter and
    // not a statement about a key that never existed.
    expect(RETIRED_PASS_KEYS.length).toBeGreaterThan(0);
    for (const retired of RETIRED_PASS_KEYS) expect(ALL_PLAN_KEYS).toContain(retired);
  });

  // Every column needs a heading, and each must be its own — two plans sharing
  // a label is how a reader ends up comparing "Event Pass" against
  // "Event Pass" and concluding the rungs are the same product.
  it("names a distinct heading key for every column", () => {
    const labels = PRICING_PLAN_KEYS.map((p) => PRICING_COLUMN_LABEL_KEY[p]);
    expect(labels.filter(Boolean)).toHaveLength(PRICING_PLAN_KEYS.length);
    expect(new Set(labels).size).toBe(PRICING_PLAN_KEYS.length);
  });

  it("renders the prose quota row for competitions.max_active", () => {
    // BOTH rungs read the prose cell: a pass IS one competition, at either size. Community's count is the fixture's.
    expect(cells("pricing.matrix.competitions.max_active")).toMatchObject({
      community: fixtureCount("competitions.max_active", "community"),
      event_pass: "pricing.matrix.passedEvent",
      pro: "∞",
    });
  });

  it("renders the prose pass cell for dashboard.public.max too, never Community's number", () => {
    // A passed competition holds no public-dashboard slot (liveUnpassedCompetition), so the pass column borrowing
    // Community's 2 read as "the pass buys nothing here". The subscription columns keep their own counts.
    const row = cells("pricing.matrix.dashboard.public.max");
    expect(row.event_pass).toBe("pricing.matrix.passedEvent");
    expect(row.community).toMatch(/^\d+$/);
    expect(row.pro).toMatch(/^\d+$/);
    expect(row.pro).not.toBe(row.community);
  });

  it("renders ∞ for unlimited ints, never the word Unlimited", () => {
    // The ∞ WITNESS. Every other int cap in this fixture is finite, or (entrants per division) a NULL that means "the format's
    // maximum" and prints as words, so competitions.max_active is the only row left that renders an infinity at all. Without
    // this assertion the case would keep its name while proving nothing about unlimited rendering.
    expect(cells("pricing.matrix.competitions.max_active").pro).toBe("∞");
    // The rule is about a CAP printing as a word (a number cell, an infinity). One row says "Unlimited" on purpose and in a sentence, by the
    // owner's word of 2026-12-14: "Unlimited streams to your own channel (YouTube)" (today's words), on the pass. It is the ONLY row
    // that may, counted here, so a second cell that learns the word is a red and not a quiet widening of the exception.
    const OWN_CHANNEL = "pricing.matrix.streaming.own_channel_free";
    const rows = sections.flatMap((sec) => sec.rows);
    expect(rows.filter((r) => /unlimited/i.test(JSON.stringify(r))).map((r) => r.labelKey), "the one row that says the word").toEqual([OWN_CHANNEL]);
    const rest = JSON.stringify(sections.map((sec) => ({ ...sec, rows: sec.rows.filter((r) => r.labelKey !== OWN_CHANNEL) })));
    expect(rest).not.toMatch(/unlimited/i);
    expect(rest).toContain("∞");
  });

  it("renders the divisions ladder and the entrants ladder as numbers (16, 64, 128), and a NULL entrants cell as 'Format maximum'", () => {
    expect(cells("pricing.matrix.divisions.per_competition.max")).toEqual({
      community: fixtureCount("divisions.per_competition.max", "community"),
      event_pass: fixtureCount("divisions.per_competition.max", "event_pass"),
      pro: fixtureCount("divisions.per_competition.max", "pro"),
    });
    // The pass beats Pro on divisions: the differential that a pass column reading Pro's number (or Community's) cannot fake.
    expect(Number(cells("pricing.matrix.divisions.per_competition.max").event_pass)).toBeGreaterThan(
      Number(cells("pricing.matrix.divisions.per_competition.max").pro),
    );
    // NULL entrants is each format's own ceiling, never "unlimited": a bracket or a league has a maximum, so ∞ would promise a
    // division the product cannot start. The cell is a dictionary KEY (the page translates it), not a number and not ∞.
    const entrants = cells("pricing.matrix.entrants.per_division.max");
    expect(entrants).toEqual({
      community: fixtureCount("entrants.per_division.max", "community"),
      event_pass: fixtureCount("entrants.per_division.max", "event_pass"),
      pro: fixtureCount("entrants.per_division.max", "pro"),
    });
    // The entrants ladder rises: Pro holds more than Community and the pass more than Pro, so no column reads another's number.
    expect(Number(entrants.event_pass)).toBeGreaterThan(Number(entrants.pro));
    expect(Number(entrants.pro)).toBeGreaterThan(Number(entrants.community));
    // A cell nobody set (NULL) is still the format's own ceiling, never "unlimited": the branch, driven through a fixture.
    const nulled = buildPricingSections({
      ...DATA,
      "entrants.per_division.max": { ...DATA["entrants.per_division.max"], event_pass: cell(null), pro: cell(null) },
    })
      .flatMap((s) => s.rows)
      .find((r) => r.labelKey === "pricing.matrix.entrants.per_division.max")!.cells;
    expect(nulled).toEqual({ community: entrants.community, event_pass: "pricing.matrix.formatMax", pro: "pricing.matrix.formatMax" });
    for (const plan of ["event_pass", "pro"] as const) expect(nulled[plan], plan).not.toBe("∞");
  });

  it("a MISSING entrants cell is a dash, never 'Format maximum': only a PRESENT NULL cell is the format's maximum", () => {
    // The other half of the NULL special case. `cellAt` hands the formatter `undefined` for a plan with no row (and, for a pass
    // column, only after its own row AND community's are both absent), and an absent row is a table that did not load or a plan
    // that was never given the key: it says nothing about a ceiling, so it must NOT claim "the format's own maximum".
    const entrantsOf = (cells: MatrixData) =>
      buildPricingSections({ ...DATA, ...cells })
        .flatMap((s) => s.rows)
        .find((r) => r.labelKey === "pricing.matrix.entrants.per_division.max")!.cells;
    const without = <T extends object>(obj: T, key: string): T =>
      Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key)) as T;
    // The fixture's entrants cells for Pro and the pass are NULL here: a PRESENT NULL cell is what says the words.
    const NULL_ENTRANTS = { ...DATA["entrants.per_division.max"]!, event_pass: cell(null), pro: cell(null) };
    const withoutPro = without(NULL_ENTRANTS, "pro");
    // Pro's row gone: Pro is a dash, the pass (a PRESENT NULL cell) still says the words.
    const noPro = entrantsOf({ "entrants.per_division.max": withoutPro });
    expect(noPro.pro).toBe("—");
    expect(noPro.event_pass).toBe("pricing.matrix.formatMax");
    // A pass column with no row of its own reads community's cell (the resolver's fall-through), a number here, not the words.
    const withoutPass = without(NULL_ENTRANTS, "event_pass");
    const noPass = entrantsOf({ "entrants.per_division.max": withoutPass });
    expect(noPass.event_pass).toBe(fixtureCount("entrants.per_division.max", "community"));
    // The whole feature gone (the table failed to load for this key): a dash in every column, the words in none.
    const withoutFeature = without(DATA, "entrants.per_division.max");
    const none = buildPricingSections(withoutFeature)
      .flatMap((s) => s.rows)
      .find((r) => r.labelKey === "pricing.matrix.entrants.per_division.max")!.cells;
    expect(none).toEqual({ community: "—", event_pass: "—", pro: "—" });
    // Anti-vacuity: the same fixture, with the cell present, DOES say the words for Pro (so the dash above is the guard's doing).
    expect(entrantsOf({ "entrants.per_division.max": NULL_ENTRANTS }).pro).toBe("pricing.matrix.formatMax");
  });

  it("reads 'Format maximum' only for entrants: every other NULL int stays ∞, and a finite entrant cap stays a number", () => {
    // The two directions of the special case. Without the first, the prose key would leak onto every NULL cap; without the
    // second, a staff-set finite cap on Pro would still print the words (the data change that must move the page).
    const finite = buildPricingSections({
      ...DATA,
      "entrants.per_division.max": { ...DATA["entrants.per_division.max"], pro: cell(512) },
    }).flatMap((s) => s.rows);
    expect(finite.find((r) => r.labelKey === "pricing.matrix.entrants.per_division.max")!.cells.pro).toBe("512");
    expect(cells("pricing.matrix.competitions.max_active").pro).toBe("∞");
    // A generic int row (teams per org) with a NULL cell: still an infinity, and still not the words. The competitions row above
    // has its own builder, so only this row can tell "the entrants feature is special" from "every NULL int is".
    const nullTeams = buildPricingSections({
      ...DATA,
      "teams.max": { ...DATA["teams.max"], pro: cell(null) },
    }).flatMap((s) => s.rows);
    expect(nullTeams.find((r) => r.labelKey === "pricing.matrix.teams.max")!.cells.pro).toBe("∞");
    // The live-shaped fixture (a number on every plan) prints the words nowhere; a fixture with NULL entrants cells for the pass and Pro prints
    // them for those two cells of the entrants row and nowhere else.
    const formatMax = (rows: { cells: Record<string, string> }[]) => rows.flatMap((r) => Object.values(r.cells)).filter((v) => v === "pricing.matrix.formatMax");
    expect(formatMax(allRows).length, "the numbers-everywhere fixture prints the words nowhere").toBe(0);
    const nulledRows = buildPricingSections({
      ...DATA,
      "entrants.per_division.max": { ...DATA["entrants.per_division.max"], event_pass: cell(null), pro: cell(null) },
    }).flatMap((s) => s.rows);
    expect(formatMax(nulledRows).length, "anti-vacuity: the entrants row prints it for the pass and Pro, nowhere else").toBe(2);
  });

  it("renders the clubs/teams/squad caps as numbers, never a bare tick", () => {
    // No pass row on any of the three, so BOTH pass columns fall through to
    // community. V393: pro clubs 20 -> 25, teams 40 -> 100, squad ∞ -> 40.
    expect(cells("pricing.matrix.clubs.max")).toMatchObject({
      community: "5",
      event_pass: "5",
      pro: "25",
    });
    expect(cells("pricing.matrix.teams.max")).toMatchObject({
      community: fixtureCount("teams.max", "community"),
      event_pass: fixtureCount("teams.max", "community"),
      pro: fixtureCount("teams.max", "pro"),
    });
    expect(cells("pricing.matrix.teams.squad_max")).toMatchObject({
      community: "23",
      event_pass: "23",
      pro: "40",
    });
  });

  it("falls BOTH pass columns through to community when neither rung has a row", () => {
    // ANTI-VACUITY FIRST. This case used to ride on schedule.checkpoints.max,
    // and V393 gave that key its own pass rows (5) — at which point the
    // assertion was reading a real pass value and no longer testing
    // fall-through at all, while still passing and still called this. The
    // vehicle now has to PROVE it has no pass row before the fall-through
    // assertion means anything.
    const KEY = "clubs.max";
    expect(DATA[KEY]!.event_pass, `${KEY} grew a pass row — pick another vehicle`).toBeUndefined();
    expect(DATA[KEY]!.event_pass_l, `${KEY} grew an L row — pick another vehicle`).toBeUndefined();
    expect(DATA[KEY]!.community, `${KEY} must differ from pro, or "falls through" is unobservable`)
      .not.toEqual(DATA[KEY]!.pro);

    // Only the columns the table actually renders — the L rung is off sale
    // (2026-09-05) and has no column any more, so asserting on its cell here
    // would assert on `undefined` and pass for the wrong reason. The rule it
    // used to witness — a pass rung with no row falls through to community —
    // is a fact about the RESOLVER, and `entitlements-sql-parity.test.ts`
    // holds it for both rungs against the live matrix.
    const c = cells(`pricing.matrix.${KEY}`);
    expect(c.event_pass).toBe(c.community);
    expect(c.pro).not.toBe(c.community);
  });

  // #244: scorers retired from ALL marketing/comparison copy. The DB key and
  // role code stay, but no scorer row may appear anywhere in the pricing table.
  it("renders no scorer row anywhere (retired from marketing, #244)", () => {
    const haystack = JSON.stringify(sections).toLowerCase();
    expect(haystack).not.toContain("scorer");
  });

  // V319 ungate (#253): officials are included on every plan. The comparison
  // must not read as a paywall — roles_multi and marks tick across all four
  // columns; only officials.auto (AI officials) is a Pro/Pro-Plus differentiator.
  it("shows officials as included on every plan, not a paywalled row", () => {
    const tick = { community: "✓", event_pass: "✓", pro: "✓" };
    expect(cells("pricing.matrix.officials.roles_multi")).toMatchObject(tick);
    expect(cells("pricing.matrix.officials.marks")).toMatchObject(tick);
    // V393 REVERSED this row. AI officials used to be the one officials line a
    // pass did NOT buy ("L is a bigger event, not a cheaper Pro"); §2 now
    // grants officials.auto on both rungs, and W2 T6 makes the gate resolve
    // against the competition so the grant is scoped to the passed event
    // rather than lifting the org. Community is the only column still denied,
    // which is what keeps the row a differentiator at all.
    expect(cells("pricing.matrix.officials.auto")).toMatchObject({
      community: "—",
      event_pass: "✓",
      pro: "✓",
    });
  });

  // The all-∞ trap: officials.per_fixture.max is ∞ on every plan after V319, so
  // it must not be rendered — a mystery ∞/∞/∞/∞ row tells no story.
  it("does not render the undifferentiated officials.per_fixture.max row", () => {
    const labelKeys = allRows.map((r) => r.labelKey);
    expect(labelKeys).not.toContain("pricing.matrix.officials.per_fixture.max");
  });

  it("the credit rows: a count per month on a subscription column, a one-time '+n' on the pass column, each with its note", () => {
    // Both rows read the catalogue for all three columns (the pass's one-off amount is its own row), and community's figure
    // must NOT fall through to the pass column.
    expect(cells("pricing.matrix.streaming.credits.monthly")).toEqual({
      community: fixtureCount("streaming.credits.monthly", "community"),
      event_pass: `+${fixtureCount("streaming.credits.monthly", "event_pass")}`,
      pro: fixtureCount("streaming.credits.monthly", "pro"),
    });
    expect(cells("pricing.matrix.ai.credits.monthly")).toEqual({
      community: fixtureCount("ai.credits.monthly", "community"),
      event_pass: `+${fixtureCount("ai.credits.monthly", "event_pass")}`,
      pro: fixtureCount("ai.credits.monthly", "pro"),
    });
    expect(
      DATA["ai.credits.monthly"]!.event_pass!.int_value,
      "the differential: the pass's top-up is not community's monthly figure",
    ).not.toBe(DATA["ai.credits.monthly"]!.community!.int_value);
    expect(
      DATA["streaming.credits.monthly"]!.event_pass!.int_value,
      "the differential: the pass's one-off stream amount is neither community's nor Pro's monthly figure",
    ).not.toBe(DATA["streaming.credits.monthly"]!.community!.int_value);
    expect(row("pricing.matrix.streaming.credits.monthly").noteKey).toBe("pricing.matrix.streaming.credits.monthly.note");
    expect(row("pricing.matrix.ai.credits.monthly").noteKey).toBe("pricing.matrix.ai.credits.monthly.note");
    // A pass with no stream row adds nothing — it never borrows community's monthly credit.
    const bare = buildPricingSections({ ...DATA, "streaming.credits.monthly": { community: cell(1), pro: cell(5) } })
      .flatMap((s) => s.rows)
      .find((r) => r.labelKey === "pricing.matrix.streaming.credits.monthly")!;
    expect(bare.cells.event_pass).toBe("—");
    // ...and the same for the AI row: no pass row adds nothing, and never borrows community's monthly figure.
    const bareAi = buildPricingSections({ ...DATA, "ai.credits.monthly": { community: cell(3), pro: cell(8) } })
      .flatMap((s) => s.rows)
      .find((r) => r.labelKey === "pricing.matrix.ai.credits.monthly")!;
    expect(bareAi.cells.event_pass).toBe("—");
    expect(bareAi.cells.community, "the subscription columns still read their own rows").toBe("3");
    // Streaming itself is on every column.
    expect(cells("pricing.matrix.streaming.relay")).toEqual({ community: "✓", event_pass: "✓", pro: "✓" });
  });

  it("folds registration.paid + fee_bps into one entry-fee cell, keyed pricing.matrix.fees", () => {
    // V310 as re-cut by V398: every column charges; the ladder is what differs. Read from `registration.fee_bps` (V577), so the
    // pass's 250 prints "2.5%", a decimal the old whole-percent column could not hold.
    // #294: the fee is FLAT across rungs — L buys size, not a cheaper cut.
    // Equal cells on the two pass columns are the assertion that keeps that
    // honest, so they move together or not at all.
    expect(cells("pricing.matrix.fees")).toMatchObject({
      community: "✓ 5%",
      event_pass: "✓ 2.5%",
      pro: "✓ 3%",
    });
    // The viewer's locale sets the decimal mark and the way the percent is written: the same 250 bps reads "2,5 %" on the French
    // page (a space before the sign, as the cards say it), and "2,5%" in Dutch.
    const feeRow = (locale: string) =>
      buildPricingSections(DATA, locale).flatMap((sec) => sec.rows).find((r) => r.labelKey === "pricing.matrix.fees")!;
    expect(feeRow("fr").cells.event_pass).toMatch(/^✓ 2,5\s%$/);
    expect(feeRow("nl").cells.event_pass).toBe("✓ 2,5%");
    expect(feeRow("fr").cells.pro, "a whole rate carries no decimal mark").toMatch(/^✓ 3\s%$/);
    // A fee row that is not a printable rate takes the figure away rather than printing a wrong one.
    const broken = buildPricingSections({ ...DATA, "registration.fee_bps": { ...DATA["registration.fee_bps"], pro: cell(2.5) } })
      .flatMap((sec) => sec.rows)
      .find((r) => r.labelKey === "pricing.matrix.fees")!;
    expect(broken.cells.pro, "a fractional bps is no rate").not.toMatch(/\d/);
    const zero = buildPricingSections({ ...DATA, "registration.fee_bps": { ...DATA["registration.fee_bps"], pro: cell(0) } })
      .flatMap((sec) => sec.rows)
      .find((r) => r.labelKey === "pricing.matrix.fees")!;
    expect(zero.cells.pro, "a rate of 0 is no rate (a checkout refuses it), never a promise of 0%").not.toMatch(/\d/);
    // The 1% rung that pro_plus carried is not a /pricing column: nothing sold carries it.
  });

  it("charges every column — no plan is barred from taking entry fees", () => {
    for (const plan of PRICING_PLAN_KEYS) {
      expect(cells("pricing.matrix.fees")[plan], plan).not.toBe("—");
    }
  });

  // W3 fix round 2, item 6 (controller extension): the fees row must disclose
  // that our cut is ADDITIVE — V398 made the percentage pure margin, so the
  // club's connected account also pays Stripe's own processing on top. Same
  // noteKey mechanism `orgsRow` already uses, not a second facility.
  it("carries the additive-fee disclosure note on the fees row", () => {
    expect(row("pricing.matrix.fees").noteKey).toBe("pricing.matrix.fees.note");
  });

  // dashboard.player_profiles is a row the Event Pass lifts that /pricing used
  // to omit entirely (classed as vestigial — see the banned-list test below);
  // it is a live gate, so the matrix has to price it. The AI run cap row that
  // used to sit alongside it was retired in v17 Phase 2 Task 5 (V322): the
  // credit wallet meters spend now, not a plan-graded per-division count.
  // BOTH halves of this pair inverted in V393, in opposite directions, and the
  // case is kept rather than deleted because the pair is the story: which of
  // the two adjacent scoring rows a pass buys is exactly what /pricing has to
  // get right. V396 (W2 T15) then inverted profiles BACK — the share loops
  // went paid — so the two rows now read identically and both sell the pass,
  // which is the third state this case has held and the reason it is written
  // as two explicit expectations rather than a shared one.
  it("renders profiles and the career rollup both as pass-lifted", () => {
    // W3-A (2026-09-06): `stats.player` (the per-division record) left the
    // pass-lifted pair here — it is free on every plan now, so the story this
    // case was built to tell moved onto `stats.player.career`, its split-off
    // leverage half. `dashboard.player_profiles` is unchanged.
    expect(cells("pricing.matrix.dashboard.player_profiles")).toMatchObject({
      community: "—",
      event_pass: "✓",
      pro: "✓",
    });
    expect(cells("pricing.matrix.stats.player.career")).toMatchObject({
      community: "—",
      event_pass: "✓",
      pro: "✓",
    });
  });

  // Owner 2026-12-14 ("add both"): the signed audit trail download is a row of the Scoring section, its marks read from the plan table
  // (Community denied, the pass and Pro granted) the way every other row's are, and never typed into the builder.
  it("prints the match audit trail as a Scoring row whose marks are the plan table's cells", () => {
    const scoring = sections.find((s) => s.labelKey === "pricing.matrix.section.scoring")!;
    expect(scoring.rows.map((r) => r.labelKey)).toContain("pricing.matrix.scoring.audit_export");
    let checked = 0;
    for (const plan of PRICING_PLAN_KEYS) {
      const granted = DATA["scoring.audit_export"]![plan]!.bool_value === true;
      expect(cells("pricing.matrix.scoring.audit_export")[plan], plan).toBe(granted ? "✓" : "—");
      checked += 1;
    }
    expect(checked, "one cell per plan column").toBe(PRICING_PLAN_KEYS.length);
    // A catalogue edit moves the row: grant Community the download and its mark becomes a tick.
    const edited = buildPricingSections({ ...DATA, "scoring.audit_export": { ...DATA["scoring.audit_export"]!, community: cell(null, true) } });
    const editedRow = edited.flatMap((s) => s.rows).find((r) => r.labelKey === "pricing.matrix.scoring.audit_export")!;
    expect(editedRow.cells.community).toBe("✓");
  });

  // W3-A: the sibling of the case above. `stats.player` (the RECORD) is now
  // included on every plan, community included — the split's whole point.
  it("renders the player-stats record as included on every plan (W3-A)", () => {
    expect(cells("pricing.matrix.stats.player")).toMatchObject({
      community: "✓",
      event_pass: "✓",
      pro: "✓",
    });
  });

  it("never renders domains.custom or any D9 vestigial key", () => {
    // `dashboard.player_profiles` was on this list and is NOT any more. It is
    // not vestigial: server/public-site/data.ts gates the public player card on
    // it, and V308 grants it to the Event Pass — so hiding it from /pricing hid
    // a thing customers pay $29 for. The rest below really are dead keys.
    // V393 added three more to this list by deleting the keys outright:
    // support.priority, officials.per_fixture.max and stats.club_championship
    // (already here). A comparison row for a key with no rows on any plan
    // renders "—" in every column — a paywall tick for something nobody sells.
    const banned = [
      "domains.custom",
      "public_pages",
      "eligibility.enforced",
      "stats.club_championship",
      "support.priority",
      "officials.per_fixture.max",
    ];
    const labelKeys = allRows.map((r) => r.labelKey);
    for (const key of banned) {
      expect(labelKeys.some((lk) => lk.includes(key))).toBe(false);
    }
  });
});

// Staff-granted rows (plan limits PR 5, design §5). `featurePlan` (lib/feature-copy.ts) is the one list of features no self-serve plan sells and
// our team switches on for one organisation; its rows print "Contact us" under every column, never a tick (no plan sells it) and never a
// bare dash (a flat "no" with nowhere to go).
describe("staff-granted rows say Contact us", () => {
  // The rows come from the engine's own declarations: every feature the domain list renders, asked of `featurePlan`.
  const rendered = ENTITLEMENT_DOMAINS.flatMap((d) => d.features);
  const staffFeatures = rendered.filter((f) => featurePlan(f) === "staff");

  it("api.write is the staff-granted row, and says Contact us in every column", () => {
    expect(staffFeatures.length, "no rendered feature is staff-granted: the sweep below would pass vacuously").toBeGreaterThan(0);
    const rows = buildPricingSections(DATA).flatMap((s) => s.rows);
    let checked = 0;
    for (const feature of staffFeatures) {
      const row = rows.find((r) => r.labelKey === `pricing.matrix.${feature}`);
      expect(row, `${feature}: the row must exist`).toBeTruthy();
      for (const plan of PRICING_PLAN_KEYS) {
        expect(row!.cells[plan], `${feature} / ${plan}`).toBe("pricing.matrix.contactUs");
        checked += 1;
      }
      expect(row!.noteKey, feature).toBe("pricing.matrix.staffGranted.note");
    }
    expect(checked, "cells checked").toBe(staffFeatures.length * PRICING_PLAN_KEYS.length);
  });

  it("does not read the row's cells from the matrix: a plan row that says true is still Contact us", () => {
    // The premise that no plan grants it is the catalogue's (entitlements-v18-staff-ceiling.test.ts holds it against the live rows);
    // what this row owes is that it never prints a tick for a feature a plan does not sell, whatever a stray row says.
    const data: MatrixData = {
      "api.write": {
        community: { bool_value: true, int_value: null },
        pro: { bool_value: true, int_value: null },
      },
    };
    const row = buildPricingSections(data)
      .flatMap((s) => s.rows)
      .find((r) => r.labelKey === "pricing.matrix.api.write")!;
    for (const plan of PRICING_PLAN_KEYS) expect(row.cells[plan], plan).toBe("pricing.matrix.contactUs");
  });

  it("is exactly the staff-granted rows of the whole table — not a blanket treatment", () => {
    const rows = buildPricingSections(DATA).flatMap((s) => s.rows);
    const noted = rows.filter((r) => r.noteKey === "pricing.matrix.staffGranted.note");
    expect(noted.map((r) => r.labelKey)).toEqual(staffFeatures.map((f) => `pricing.matrix.${f}`));
    // Nothing else prints it: a Pro-gated key's row keeps reading its cells.
    const other = rows.filter((r) => r.noteKey !== "pricing.matrix.staffGranted.note");
    expect(other.length, "the rest of the table was not read").toBeGreaterThan(20);
    for (const r of other) {
      for (const plan of PRICING_PLAN_KEYS) expect(r.cells[plan], `${r.labelKey} / ${plan}`).not.toBe("pricing.matrix.contactUs");
    }
  });

  it("leaves the orgs.max_owned and fees rows' own notes untouched", () => {
    const rows = buildPricingSections(DATA).flatMap((s) => s.rows);
    expect(rows.find((r) => r.labelKey === "pricing.matrix.orgs.max_owned")?.noteKey).toBe(
      "pricing.matrix.orgs.max_owned.note",
    );
    expect(rows.find((r) => r.labelKey === "pricing.matrix.fees")?.noteKey).toBe(
      "pricing.matrix.fees.note",
    );
  });

  it("a row with no tick in any shown column keeps its place when columns are hidden", () => {
    // `sectionsForColumns` hides a row whose only ticks sit in a hidden column; a Contact-us row has no tick anywhere, so it stays.
    const all = buildPricingSections(DATA);
    const columns = PRICING_PLAN_KEYS.filter((p) => p !== "event_pass");
    const shown = sectionsForColumns(all, columns).flatMap((s) => s.rows);
    expect(shown.some((r) => r.labelKey === "pricing.matrix.api.write")).toBe(true);
  });
});

// V310 (D18/D19/D20) — the packaging decision itself, asserted against the live
// matrix rather than the fixture above. A fixture can be edited to say anything;
// this is the row that has to exist for /pricing and the resolver to agree.
//
// Real Postgres required; skipped without DATABASE_URL (CI sets it).
describe.skipIf(!HAS_DB)("V310 packaging: logos + paid entry for everyone", () => {
  const load = async (key: string) => {
    const rows = await sql<{ plan_key: string; bool_value: boolean | null; int_value: number | null }[]>`
      select plan_key, bool_value, int_value from plan_entitlements where feature_key = ${key}`;
    return (plan: string) => rows.find((r) => r.plan_key === plan);
  };

  it("grants org logos (branding) on every plan, community included", async () => {
    const get = await load("branding");
    for (const plan of ["community", "event_pass", "pro"]) {
      expect(get(plan)?.bool_value, plan).toBe(true);
    }
  });

  it("grants registration.paid on every plan, community included", async () => {
    const get = await load("registration.paid");
    for (const plan of ["community", "event_pass", "pro"]) {
      expect(get(plan)?.bool_value, plan).toBe(true);
    }
  });

  // The community row must EXIST and be > 0. `feeBpsFor` (server/usecases/registrations/) REFUSES a checkout with
  // `fee_rate_unread` when getLimit returns null OR <= 0 (A2a: there is no fallback to the admin platform default any more).
  // Existence is asserted directly, on the row itself, whatever the numbers do next.
  //
  // The ladder is in BASIS POINTS: `registration.fee_bps` is the key a charge reads (V577). The legacy percent rows stay until
  // the contract migration drops them, and v577-fee-bps-migration.test.ts pins that they still say floor(bps / 100).
  it("ladders registration.fee_bps 500/250/250/300 with an EXPLICIT community row", async () => {
    const get = await load("registration.fee_bps");
    expect(get("community"), "community needs a real row, not a fallback").toBeDefined();
    expect(get("community")?.int_value).toBe(500);
    expect(get("event_pass")?.int_value).toBe(250);
    expect(get("event_pass_l")?.int_value).toBe(250);
    expect(get("pro")?.int_value).toBe(300);
    expect(get("community")!.int_value!).toBeGreaterThan(0);
    // The pass undercuts Community (it is a saving), and every rung's rate is a printable one.
    expect(get("event_pass")!.int_value!).toBeLessThan(get("community")!.int_value!);
    for (const plan of ["community", "event_pass", "event_pass_l", "pro"]) {
      const bps = get(plan)?.int_value;
      expect(Number.isInteger(bps) && bps! > 0 && bps! <= 10_000, `${plan} is a rate a page may print (${bps} bps)`).toBe(true);
    }
  });

  // Deliberate: logos are table stakes, removing OUR badge is not. V396 (W2
  // T15, owner ruling 2026-09-03) moved it off Pro as well — the badge is
  // shown on every self-serve plan now, and removing it is a staff grant, so
  // no plan row grants it.
  it("leaves dashboard.branding denied to every self-serve plan — a staff grant lifts it", async () => {
    const get = await load("dashboard.branding");
    expect(get("community")?.bool_value).toBe(false);
    expect(get("event_pass")?.bool_value).toBe(false);
    expect(get("event_pass_l")?.bool_value).toBe(false);
    expect(get("pro")?.bool_value).toBe(false);
  });

  // Consequence the guard depends on: branding and registration.paid must stop
  // being "lifted by the pass" (community now equals event_pass), while
  // fee_bps stays lifted (the pass's 250 against Community's 500).
  it("drops branding + registration.paid from the pass-lifted set, keeps fee_bps", async () => {
    const lifted = await sql<{ feature_key: string }[]>`
      select ep.feature_key
      from plan_entitlements ep
      left join plan_entitlements c
        on c.plan_key = 'community' and c.feature_key = ep.feature_key
      where ep.plan_key = 'event_pass'
        and (ep.bool_value is distinct from c.bool_value
             or ep.int_value is distinct from c.int_value)`;
    const keys = lifted.map((r) => r.feature_key);
    expect(keys).not.toContain("branding");
    expect(keys).not.toContain("registration.paid");
    expect(keys).toContain("registration.fee_bps");
  });
});

// The scale ladder, asserted against the LIVE matrix rather than the fixture above, because a fixture can be edited to say
// anything and the resolver reads the table. The packaging decision these cases hold is a SHAPE, not a column of numbers (the
// numbers themselves are pinned once, against the signed design table, by `entitlements-v18-matrix.test.ts`): Community is
// finite on both axes, the pass lifts entrants above Community (by NULL, the format's maximum, or by a number), the pass beats
// Pro on divisions, and the active-competition count is lifted by leaving the count, never by a pass row.
//
// Real Postgres required; skipped without DATABASE_URL (CI sets it).
describe.skipIf(!HAS_DB)("scale caps: the shape of the free, pass and Pro ladders", () => {
  const load = async (key: string) => {
    const rows = await sql<{ plan_key: string; bool_value: boolean | null; int_value: number | null }[]>`
      select plan_key, bool_value, int_value from plan_entitlements where feature_key = ${key}`;
    return (plan: string) => rows.find((r) => r.plan_key === plan);
  };

  it("ladders entrants.per_division.max: Community 16, Pro 64 and the pass 128 (owner decision 2026-12-13), all finite and rising", async () => {
    const get = await load("entrants.per_division.max");
    // A missing row resolves to 0 (`const base = row ? row.int_value : 0`): Community needs a real, finite, positive one.
    expect(get("community"), "community must keep a row — a missing one denies, it does not free").toBeDefined();
    expect(get("community")?.int_value).toEqual(expect.any(Number));
    expect(get("community")!.int_value!).toBeGreaterThan(0);
    // The pass MUST rise above community, or it lifts nothing and the key drops out of the pass-lifted set.
    expect(get("event_pass"), "the pass keeps a row; a missing one would fall through to community").toBeDefined();
    expect(get("pro"), "pro must keep a row").toBeDefined();
    expect({ community: get("community")?.int_value, pro: get("pro")?.int_value, event_pass: get("event_pass")?.int_value }, "the owner's three figures").toEqual({
      community: 16,
      pro: 64,
      event_pass: 128,
    });
    // V393: the dormant L rung is a FINITE 512, never the old ∞.
    expect(get("event_pass_l")?.int_value).toEqual(expect.any(Number));
  });

  it("keeps entrants.per_division.max in the pass-lifted set", async () => {
    const get = await load("entrants.per_division.max");
    expect(get("event_pass")?.int_value).not.toBe(get("community")?.int_value);
  });

  it("keeps community's competitions.max_active finite; pro stays unlimited", async () => {
    const get = await load("competitions.max_active");
    // The row must EXIST and be finite — a deleted row resolves to 0 (`const base = row ? row.int_value : 0`), which would bar
    // a free org from running any competition at all rather than a few.
    expect(get("community"), "community must keep a row — a missing one denies, it does not free").toBeDefined();
    expect(get("community")?.int_value).toEqual(expect.any(Number));
    expect(get("pro"), "pro must keep a row").toBeDefined();
    expect(get("pro")?.int_value, "Pro's headline is \"unlimited competitions\"").toBeNull();
  });

  it("gives the pass more divisions than Pro, and Pro more than community", async () => {
    const get = await load("divisions.per_competition.max");
    const n = (plan: string) => get(plan)?.int_value;
    for (const plan of ["community", "event_pass", "pro"]) expect(n(plan), `${plan} is finite`).toEqual(expect.any(Number));
    expect(n("event_pass")!, "the pass beats Pro on divisions (design 2026-12-06 §2)").toBeGreaterThan(n("pro")!);
    expect(n("pro")!).toBeGreaterThan(n("community")!);
  });

  // Deliberate absence, not an oversight. A passed competition is already
  // excluded from the active count (server/usecases/competitions.ts) — that is
  // the mechanism. An event_pass row here would additionally raise the ORG-WIDE
  // cap for any org holding one pass, which is not what the pass sells.
  it("adds no event_pass row for competitions.max_active", async () => {
    const get = await load("competitions.max_active");
    expect(get("event_pass")).toBeUndefined();
  });
});

// V341 (v17 #294) — the L rung, now HIDDEN (owner decision 2026-09-05). This
// describe used to prove /pricing rendered a column for it. It has been split
// along the line the decision draws, because the two halves are different kinds
// of claim and only one of them changed:
//
//   • the TABLE is a shipped selling surface, so it stops expecting L;
//   • the MATRIX is the seed, so it keeps validating L exactly as before. The
//     rung is dormant, not deleted, and a dormant rung whose numbers nobody
//     checks any more is a rung that cannot be put back on sale safely.
//
// Built by replaying the exact read `pricing/page.tsx` performs, so a plan key
// dropped from PRICING_PLAN_KEYS takes this test down with the page.
//
// Real Postgres required; skipped without DATABASE_URL (CI sets it).
describe.skipIf(!HAS_DB)("the hidden L rung: out of the table, intact in the matrix", () => {
  const liveRows = async () => {
    const rows = await sql<
      { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[]
    >`
      select plan_key, feature_key, bool_value, int_value
      from plan_entitlements where plan_key = any(${[...PRICING_PLAN_KEYS]})`;
    const data: MatrixData = {};
    for (const r of rows) {
      (data[r.feature_key] ??= {})[r.plan_key] = {
        bool_value: r.bool_value,
        int_value: r.int_value,
      };
    }
    return buildPricingSections(data).flatMap((s) => s.rows);
  };

  it("does not even SELECT the hidden rung — no column can render without the row", async () => {
    expect([...PRICING_PLAN_KEYS]).not.toContain("event_pass_l");
    // Enumerated from the rendered rows, not inferred: every row's cell set is
    // the column set, so a stray column would show up here whatever the tuple
    // said.
    const rows = await liveRows();
    expect(rows.length, "no rows rendered — the check below proves nothing").toBeGreaterThan(5);
    for (const r of rows) {
      expect(Object.keys(r.cells).sort().join(","), r.labelKey).toBe(
        [...PRICING_PLAN_KEYS].sort().join(","),
      );
    }
  });

  it("still renders M's own caps — the offer that IS on sale", async () => {
    const rows = await liveRows();
    const cells = (k: string) => rows.find((r) => r.labelKey === k)!.cells;
    // The expected cells come from a direct read of the pass's own rows, not from the renderer.
    const [divisions] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements where plan_key = 'event_pass' and feature_key = 'divisions.per_competition.max'`;
    const [entrants] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements where plan_key = 'event_pass' and feature_key = 'entrants.per_division.max'`;
    expect(divisions?.int_value, "the pass has a finite division cap").toEqual(expect.any(Number));
    expect(cells("pricing.matrix.divisions.per_competition.max").event_pass).toBe(String(divisions!.int_value));
    expect(entrants, "the pass has an entrants row").toBeDefined();
    expect(entrants!.int_value, "premise: the pass's entrants cell is the owner's figure (2026-12-13), so the table says that number").toBe(128);
    expect(cells("pricing.matrix.entrants.per_division.max").event_pass).toBe(String(entrants!.int_value));
  });

  // THE DORMANCY GUARD, moved off the rendered table and onto the matrix.
  //
  // The two failure modes it has always caught, unchanged:
  //   • L's rows fall back to M's values (the pre-#294 shape) -> the list comes
  //     back EMPTY and the assertion prints the two keys it expected;
  //   • L falls through to COMMUNITY on keys M lifts -> extra rows join the
  //     list and it prints exactly which ones.
  // Compared as a joined STRING because the JSON reporter elides array
  // elements and would name neither side.
  //
  // Read straight from `plan_entitlements` now, because the rung has no
  // rendered cells to compare. That is the point: hiding the rung must not
  // stop anyone checking that its matrix is still coherent, or the day it goes
  // back on sale it sells whatever the last unrelated migration left behind.
  // V426 (owner ruling 2026-09-29, Streaming R1 Task 14b) adds a THIRD deliberate divergence:
  // `streaming.credits.monthly` — the passes' one-off match credits. V577 (2026-12-06) re-figures M (25 divisions, the format's
  // maximum for entrants, 10 stream credits) and gives it rows for `ai.credits.monthly`, `streaming.own_channel_free` and
  // `streaming.courts_at_once.max`; the dormant L rung is left as it was, so the differing set is those six keys. C1 deletes
  // L, and this case goes with it.
  it("keeps L's matrix differing from M on exactly the keys V341, V426 and V577 override", async () => {
    const rows = await sql<
      { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[]
    >`
      select plan_key, feature_key, bool_value, int_value
      from plan_entitlements where plan_key in ('event_pass', 'event_pass_l')`;
    const by = (plan: string) =>
      new Map(rows.filter((r) => r.plan_key === plan).map((r) => [r.feature_key, r]));
    const m = by("event_pass");
    const l = by("event_pass_l");
    expect(m.size, "no M rows — the diff below proves nothing").toBeGreaterThan(5);
    expect(l.size, "no L rows — the rung has lost its matrix").toBeGreaterThan(5);
    const differing = [...new Set([...m.keys(), ...l.keys()])]
      .filter((key) => {
        const a = m.get(key);
        const b = l.get(key);
        return (
          a?.bool_value !== b?.bool_value ||
          a?.int_value !== b?.int_value ||
          !a !== !b
        );
      })
      .sort()
      .join(", ");
    expect(differing).toBe(
      "ai.credits.monthly, divisions.per_competition.max, entrants.per_division.max, streaming.courts_at_once.max, streaming.credits.monthly, streaming.own_channel_free",
    );
  });
});

// Plan limits C7: the Screens section. The slideshow and the court screens are on EVERY plan (nothing asks an entitlement to open
// them, which `screens-every-plan.test.ts` holds from the product's side), so their two rows are ticks that no `plan_entitlements`
// row backs; what a plan changes is how fast the screens update, which IS a row (`realtime`). The section is the reader's answer to
// "can I put it on a TV without paying", and the rows read in the order the question is asked. The fourth row reads the SAME `realtime`
// row as the third (owner, 2026-12-11): what it decides is also how fast live scores reach the public pages.
describe("buildPricingSections: the Screens section", () => {
  const SECTION = "pricing.matrix.section.screens";
  const ROWS = ["pricing.matrix.screens.slideshow", "pricing.matrix.screens.court", "pricing.matrix.realtime", "pricing.matrix.realtime.scores"];
  const screens = (data: MatrixData) => buildPricingSections(data).find((s) => s.labelKey === SECTION);

  it("is one section of four rows, slideshow first, then court screens, then how instantly the screens update, then the live scores", () => {
    const section = screens(DATA);
    expect(section, "the section exists").toBeDefined();
    expect(section!.rows.map((r) => r.labelKey)).toEqual(ROWS);
  });

  it("ticks the slideshow and the court screens in every column, whatever the table says (they have no row to read)", () => {
    let checked = 0;
    for (const data of [DATA, {} as MatrixData]) {
      for (const r of screens(data)!.rows.slice(0, 2)) {
        for (const plan of PRICING_PLAN_KEYS) {
          expect(r.cells[plan], `${r.labelKey} / ${plan}`).toBe("✓");
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: two tables x two rows x every column").toBe(2 * 2 * PRICING_PLAN_KEYS.length);
  });

  it("reads `realtime` for the third row: Community no, the pass and Pro yes; flipping the cell flips the column", () => {
    const third = (data: MatrixData) => screens(data)!.rows[2]!.cells;
    expect(third(DATA)).toEqual({ community: "—", event_pass: "✓", pro: "✓" });
    const flipped = { ...DATA, realtime: { ...DATA.realtime, community: cell(null, true), pro: cell(null, false) } };
    expect(third(flipped)).toEqual({ community: "✓", event_pass: "✓", pro: "—" });
    // What a plan without it still gets is said under the row, not left for the reader to wonder at the dash.
    expect(screens(DATA)!.rows[2]!.noteKey).toBe("pricing.matrix.realtime.note");
    expect(screens(DATA)!.rows[0]!.noteKey, "the every-plan rows have nothing to qualify").toBeUndefined();
    // The key leaves the Brand section: one row, one place.
    const brand = buildPricingSections(DATA).find((s) => s.labelKey === "pricing.matrix.section.brand")!;
    expect(brand.rows.map((r) => r.labelKey)).not.toContain("pricing.matrix.realtime");
  });

  it("reads `realtime` for the fourth row too, from the same cells: Community no, the pass and Pro yes, and flipping the cell flips both rows", () => {
    const rows = (data: MatrixData) => screens(data)!.rows;
    const fourth = (data: MatrixData) => rows(data)[3]!.cells;
    expect(rows(DATA)[3]!.labelKey).toBe("pricing.matrix.realtime.scores");
    expect(fourth(DATA)).toEqual({ community: "—", event_pass: "✓", pro: "✓" });
    const flipped = { ...DATA, realtime: { ...DATA.realtime, community: cell(null, true), pro: cell(null, false) } };
    expect(fourth(flipped)).toEqual({ community: "✓", event_pass: "✓", pro: "—" });
    expect(fourth(flipped), "one entitlement, two rows: they cannot disagree").toEqual(rows(flipped)[2]!.cells);
    // What a plan without it still gets is said under the row, in its own words (the scores, not the screens).
    expect(rows(DATA)[3]!.noteKey).toBe("pricing.matrix.realtime.scores.note");
    expect(rows(DATA)[3]!.noteKey).not.toBe(rows(DATA)[2]!.noteKey);
    // An unloaded table never ticks it: the row has an entitlement behind it, unlike the two every-plan rows above it.
    expect(fourth({} as MatrixData)).toEqual({ community: "—", event_pass: "—", pro: "—" });
    // The key is in this section only: the row is rendered once, by the section that owns `realtime`.
    const every = buildPricingSections(DATA).flatMap((s) => s.rows.map((r) => r.labelKey));
    expect(every.filter((k) => k === "pricing.matrix.realtime.scores")).toHaveLength(1);
  });
});

// Plan limits D7 (owner, 2026-12-13): the streaming section gains two rows, "Streaming to your own channel" (first "Free on an Event Pass", a
// tick; since 2026-12-14 a sentence in every column) and "Courts streaming at once", straight after the free-streams row. Both read `plan_entitlements` like every other row; what V577 declared for them is the oracle here.
describe("buildPricingSections: the streaming section's two plan-limit rows (D7)", () => {
  const SECTION = "pricing.matrix.section.streaming";
  const OWN = "streaming.own_channel_free";
  const COURTS = "streaming.courts_at_once.max";
  const OWN_LABEL = `pricing.matrix.${OWN}`;
  const COURTS_LABEL = `pricing.matrix.${COURTS}`;
  const rowsOf = (data: MatrixData) => buildPricingSections(data).find((s) => s.labelKey === SECTION)!.rows;
  const rowOf = (data: MatrixData, labelKey: string) => rowsOf(data).find((r) => r.labelKey === labelKey)!;

  it("lists both after the free-streams row, in that order, and in no other section", () => {
    expect(rowsOf(DATA).map((r) => r.labelKey)).toEqual([
      "pricing.matrix.streaming.relay",
      "pricing.matrix.streaming.overlay",
      "pricing.matrix.streaming.credits.monthly",
      OWN_LABEL,
      COURTS_LABEL,
    ]);
    for (const key of [OWN, COURTS]) {
      expect(ENTITLEMENT_DOMAINS.filter((d) => d.features.includes(key)).map((d) => d.slug), key).toEqual(["streaming"]);
    }
  });

  it("says what a stream to your own channel costs on each plan: the sentence on the plan V577 grants it to, the cost of a match on the rest", () => {
    // The wording and the per-locale cases are `pricing-matrix-stream-rows.test.ts`'s; this is the pivot: WHICH plan's cell says which.
    const unlimited = enMarketing["pricing.matrix.streaming.own_channel_free.unlimited"];
    const expected = Object.fromEntries(PRICING_PLAN_KEYS.map((p) => [p, v577Row(p, OWN).bool_value === true ? unlimited : PER_MATCH]));
    expect(rowOf(DATA, OWN_LABEL).cells).toEqual(expected);
    // The differential: the three columns do not all say the same, so a row that said one thing everywhere cannot pass.
    expect(Object.values(expected).filter((c) => c === unlimited), "one plan is granted it").toHaveLength(1);
    expect(expected.event_pass, "the pass is that plan").toBe(unlimited);
    // The cell is READ: flipping the pass off and Community on swaps the two columns.
    const flipped = { ...DATA, [OWN]: { ...DATA[OWN], event_pass: cell(null, false), community: cell(null, true) } };
    expect(rowOf(flipped, OWN_LABEL).cells).toMatchObject({ community: unlimited, event_pass: PER_MATCH, pro: PER_MATCH });
    // An unloaded table says nothing about it.
    expect(rowOf({} as MatrixData, OWN_LABEL).cells).toEqual({ community: "—", event_pass: "—", pro: "—" });
  });

  it("prints the courts figure of each plan from V577's rows, never a number of its own", () => {
    const expected = Object.fromEntries(PRICING_PLAN_KEYS.map((p) => [p, String(v577Row(p, COURTS).int_value)]));
    expect(rowOf(DATA, COURTS_LABEL).cells).toEqual(expected);
    // The three columns differ, so a row that printed one plan's figure everywhere cannot pass.
    expect(new Set(Object.values(expected)).size, "premise: the plans' figures differ").toBe(PRICING_PLAN_KEYS.length);
    // A staff-set cell moves its column and nothing else; NULL is "no limit" (the catalogue's word), printed as the infinity every int row uses.
    const moved = { ...DATA, [COURTS]: { ...DATA[COURTS], pro: cell(37) } };
    expect(rowOf(moved, COURTS_LABEL).cells).toEqual({ ...expected, pro: "37" });
    const unlimited = { ...DATA, [COURTS]: { ...DATA[COURTS], pro: cell(null) } };
    expect(rowOf(unlimited, COURTS_LABEL).cells.pro).toBe("∞");
    // A missing row is a dash for a subscription, and a pass with no row of its own takes the Community figure (the resolver's own fall-through).
    const bare = { ...DATA, [COURTS]: { pro: DATA[COURTS]!.pro! } };
    expect(rowOf(bare, COURTS_LABEL).cells).toEqual({ community: "—", event_pass: "—", pro: expected.pro });
    const passless = { ...DATA, [COURTS]: { community: DATA[COURTS]!.community!, pro: DATA[COURTS]!.pro! } };
    expect(rowOf(passless, COURTS_LABEL).cells.event_pass).toBe(expected.community);
  });

  it("gives each its note, under its own key (the bubble's text)", () => {
    expect(rowOf(DATA, OWN_LABEL).noteKey).toBe(`${OWN_LABEL}.note`);
    expect(rowOf(DATA, COURTS_LABEL).noteKey).toBe(`${COURTS_LABEL}.note`);
    // ...and the rows beside them keep theirs: the free-streams row its note, the two with nothing to qualify none.
    expect(rowOf(DATA, "pricing.matrix.streaming.credits.monthly").noteKey).toBe("pricing.matrix.streaming.credits.monthly.note");
    expect(rowOf(DATA, "pricing.matrix.streaming.relay").noteKey).toBeUndefined();
    expect(rowOf(DATA, "pricing.matrix.streaming.overlay").noteKey).toBeUndefined();
  });
});

// Plan limits D7 review (owner, 2026-12-13): the Event Pass column leaves the table while the pass is off sale (config/on-sale.json). A
// row whose ONLY tick is in a column that left would then print dashes everywhere, and a pass-only tick with two dashes beside it reads as
// "not included" (the own-channel row used to be one; it says something in every column now, so it stays). `sectionsForColumns` is the one rule that hides such a row (and a heading left over nothing).
describe("sectionsForColumns: a row whose only tick is in a column that is not shown is not shown", () => {
  const OWN_LABEL = "pricing.matrix.streaming.own_channel_free";
  const ALL: readonly PricingPlanKey[] = PRICING_PLAN_KEYS;
  const NO_PASS = ALL.filter((p) => p !== "event_pass");
  const labels = (sections: PricingSection[]) => sections.flatMap((s) => s.rows.map((r) => r.labelKey));
  const row = (labelKey: string, cells: Partial<Record<PricingPlanKey, string>>): PricingRow => ({
    labelKey,
    cells: { community: "—", event_pass: "—", pro: "—", ...cells },
  });

  it("keeps every row and every section when every column is shown (and checks there were some to keep)", () => {
    const sections = buildPricingSections(DATA);
    const total = labels(sections).length;
    expect(total, "anti-vacuity: the fixture has rows").toBeGreaterThan(40);
    expect(sectionsForColumns(sections, ALL)).toEqual(sections);
    expect(labels(sectionsForColumns(sections, ALL))).toHaveLength(total);
  });

  it("keeps the own-channel row when the pass column is not shown: it has no tick, and its Community and Pro cells still say what a stream costs", () => {
    // Task 7b reworded the row from a tick under the pass into a sentence in every column, so the rule that hides a pass-only TICK has nothing
    // of this row to hide. The rule itself is held by the synthetic rows below (`passOnly`), and by the real table: no row of the live
    // fixture is ticked in the pass column alone any more, which is the premise that makes "nothing dropped" the right answer here.
    expect(v577Row("event_pass", "streaming.own_channel_free").bool_value, "premise: the pass still holds it").toBe(true);
    const sections = buildPricingSections(DATA);
    const before = labels(sections);
    const after = labels(sectionsForColumns(sections, NO_PASS));
    expect(before.length, "anti-vacuity: a real table").toBeGreaterThan(40);
    expect(before).toContain(OWN_LABEL);
    expect(after).toContain(OWN_LABEL);
    const cellsLeft = sectionsForColumns(sections, NO_PASS).flatMap((s) => s.rows).find((r) => r.labelKey === OWN_LABEL)!.cells;
    expect([cellsLeft.community, cellsLeft.pro], "what is left of the row").toEqual([PER_MATCH, PER_MATCH]);
    expect(after, "and no other row left either").toEqual(before);
  });

  it("keeps a row with a number in it (no tick anywhere): the courts row stays, whatever the columns", () => {
    const sections = buildPricingSections(DATA);
    for (const columns of [NO_PASS, ALL.filter((p) => p !== "pro"), ["community"] as PricingPlanKey[]]) {
      expect(labels(sectionsForColumns(sections, columns)), columns.join("+")).toContain("pricing.matrix.streaming.courts_at_once.max");
    }
  });

  it("keeps a row ticked in a shown column as well as a hidden one, and sees a tick that carries text (the fees row's '✓ 5%')", () => {
    const sections: PricingSection[] = [
      {
        labelKey: "s",
        rows: [
          row("both", { community: "✓", event_pass: "✓" }),
          row("passOnly", { event_pass: "✓" }),
          row("passOnlyWithText", { event_pass: "✓ 3%" }),
          row("proOnly", { pro: "✓" }),
          row("nowhere", { community: "5", event_pass: "8", pro: "12" }),
        ],
      },
    ];
    expect(labels(sectionsForColumns(sections, NO_PASS))).toEqual(["both", "proOnly", "nowhere"]);
    // The rule is about columns, not about the pass: with Pro hidden instead, it is the Pro-only row that goes.
    expect(labels(sectionsForColumns(sections, ALL.filter((p) => p !== "pro")))).toEqual(["both", "passOnly", "passOnlyWithText", "nowhere"]);
  });

  it("drops a section it leaves empty, and returns nothing for nothing", () => {
    const sections: PricingSection[] = [
      { labelKey: "gone", rows: [row("passOnly", { event_pass: "✓" })] },
      { labelKey: "stays", rows: [row("both", { community: "✓" })] },
    ];
    expect(sectionsForColumns(sections, NO_PASS).map((s) => s.labelKey)).toEqual(["stays"]);
    expect(sectionsForColumns([], NO_PASS)).toEqual([]);
    expect(sectionsForColumns([{ labelKey: "empty", rows: [] }], ALL)).toEqual([]);
  });
});

// FIXTURE_MIRRORS_THE_LIVE_MATRIX — the guard that was missing.
//
// `DATA` at the top of this file has always claimed to "mirror the real
// local-DB values", and for three migrations that claim was only a comment.
// V393 moved thirteen of its cells; every renderer case above stayed GREEN
// while asserting a matrix that no longer existed, because a fixture is
// perfectly consistent with itself. The renderer tests are still worth having
// as pure tests (they run without a DB, and they test formatting rather than
// data) — they are only worth having if the fixture is true.
//
// Real Postgres required; skipped without DATABASE_URL (CI sets it).
describe.skipIf(!HAS_DB)("the fixture above still mirrors the live matrix", () => {
  it("matches plan_entitlements cell for cell, absences included", async () => {
    const keys = Object.keys(DATA);
    // Anti-vacuity: an empty DATA (or an empty query result) satisfies a
    // cell-by-cell comparison trivially.
    expect(keys.length, "DATA is empty \u2014 the comparison below proves nothing").toBeGreaterThan(10);

    const rows = await sql<
      { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[]
    >`select plan_key, feature_key, bool_value, int_value from plan_entitlements`;
    expect(rows.length, "plan_entitlements is empty").toBeGreaterThan(100);

    const live = new Map<string, { bool_value: boolean | null; int_value: number | null }>();
    for (const r of rows) live.set(`${r.feature_key} ${r.plan_key}`, r);

    const drift: string[] = [];
    for (const key of keys) {
      for (const plan of PRICING_PLAN_KEYS) {
        const fixture = DATA[key]![plan];
        const db = live.get(`${key} ${plan}`);
        // An ABSENT row is a value: the resolver reads no-row as 0 for an int
        // and as denied for a bool, and the pricing pivot falls a pass column
        // through to community. So absence is compared, not skipped \u2014 that is
        // what catches a pass row appearing or disappearing under the fixture,
        // which is exactly what V393 did to schedule.checkpoints.max and
        // teams.squad_max in opposite directions.
        if (!fixture && !db) continue;
        if (!fixture || !db) {
          drift.push(`${key}/${plan}: fixture ${fixture ? "has" : "has NO"} cell, db ${db ? "has" : "has NO"} row`);
          continue;
        }
        if (fixture.int_value !== db.int_value) {
          drift.push(`${key}/${plan}: fixture int=${fixture.int_value}, db int=${db.int_value}`);
        }
        if (fixture.bool_value !== db.bool_value) {
          drift.push(`${key}/${plan}: fixture bool=${fixture.bool_value}, db bool=${db.bool_value}`);
        }
      }
    }
    expect(drift, `the DATA fixture has drifted from plan_entitlements:\n${drift.join("\n")}`).toEqual([]);
  });
});
