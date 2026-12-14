// Catalog loader (D1a design doc): loaded + zod-parsed at module init, so a
// broken catalog entry fails EVERY test that imports it, not just this file
// — this file additionally pins the exact launch set and re-asserts the
// StageKind guard explicitly (belt-and-suspenders against a future catalog
// entry reintroducing the API-vs-engine StageKind divergence even if the
// loader's own parse were ever loosened).
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expandSources, placeDescriptors } from "@seazn/engine/competition";
import { builtinModules } from "@seazn/engine/sports";
import { StageKind } from "@/server/api-v1/schemas";
import { generate } from "@/server/usecases/stages/generators";
import { TEMPLATE_CATALOG, getTemplate } from "../catalog";
import { resolveTemplate } from "../resolve";
import { sportRefusesStageKind } from "@/lib/chess-individual-only";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

// The 8-template design-doc catalog: P4's 5 + P7's 3 (euro24/
// t20-super8/league-playoff), the ones that needed D4's StageSeeding; plus W5's
// sport-agnostic super-groups (X-BD-3, NEW-W1d-5).
const CATALOG_KEYS = [
  "slam128",
  "swiss11",
  "wc32",
  "americano-night",
  "box-league",
  "euro24",
  "t20-super8",
  "league-playoff",
  "super-groups",
];

describe("template catalog", () => {
  it("ships exactly the 9 catalog templates, each parsed and unique by key", () => {
    expect(TEMPLATE_CATALOG.map((t) => t.key).sort()).toEqual([...CATALOG_KEYS].sort());
  });

  it("getTemplate resolves a known key and returns null for an unknown one", () => {
    expect(getTemplate("slam128")?.key).toBe("slam128");
    expect(getTemplate("does-not-exist")).toBeNull();
  });

  it("every catalog entry's stage kinds are admitted by the API StageKind enum (the 9-vs-6 divergence guard)", () => {
    for (const template of TEMPLATE_CATALOG) {
      for (const division of template.divisions) {
        for (const stage of division.stages) {
          expect(
            StageKind.safeParse(stage.kind).success,
            `${template.key}: stage kind '${stage.kind}' must be a DB-checked StageKind`,
          ).toBe(true);
        }
      }
    }
  });

  // createFromTemplate writes a template's stages straight into `stages` (usecases/templates.ts), past the stage batch
  // gates, so the catalog itself owes the stage-kind rule: chess is individual-only (owner ruling 2026-10-26, follow-up
  // to #1027) and no catalog division may seat chess in an americano/mexicano stage. Counted, so an empty walk fails.
  it("no catalog division seats a stage kind its own sport refuses (chess: no americano or mexicano)", () => {
    let stages = 0;
    let chessDivisions = 0;
    for (const template of TEMPLATE_CATALOG) {
      for (const division of template.divisions) {
        if (division.sportKey === "boardgame") chessDivisions++;
        for (const stage of division.stages) {
          stages++;
          expect(sportRefusesStageKind(division.sportKey, stage.kind), `${template.key}/${division.sportKey}/${stage.kind}`).toBe(false);
        }
      }
    }
    expect(stages).toBeGreaterThanOrEqual(CATALOG_KEYS.length);
    // The rule has a chess division to bite on (swiss11), and americano-night is the americano the rule must leave to tennis.
    expect(chessDivisions).toBeGreaterThan(0);
    expect(sportRefusesStageKind("boardgame", "americano")).toBe(true);
    expect(getTemplate("americano-night")!.divisions.some((d) => d.sportKey !== "boardgame" && d.stages.some((st) => st.kind === "americano"))).toBe(true);
  });

  // createFromTemplate inserts its divisions itself (usecases/templates.ts), past the duplicate-name check the other doors
  // ask (P1 group 2), so the catalog owes it: no template may name two of its divisions the same, in any locale.
  it("each template's division names are distinct in every locale", () => {
    const locales: Record<string, unknown>[] = [uiEn, uiEs, uiFr, uiNl];
    let checked = 0;
    for (const template of TEMPLATE_CATALOG) {
      for (const [i, dict] of locales.entries()) {
        const names = template.divisions.map((d) => String(dict[d.i18nNameKey]).trim().toLowerCase());
        expect(new Set(names).size, `${template.key}, locale #${i}: ${names.join(", ")}`).toBe(names.length);
        checked++;
      }
    }
    expect(checked, "templates x locales checked").toBe(TEMPLATE_CATALOG.length * locales.length);
  });

  it("every i18n key referenced by the catalog is a dotted templates.* key, never literal English", () => {
    for (const template of TEMPLATE_CATALOG) {
      expect(template.i18n.nameKey).toMatch(/^templates\./);
      expect(template.i18n.descriptionKey).toMatch(/^templates\./);
      for (const division of template.divisions) {
        expect(division.i18nNameKey).toMatch(/^templates\./);
        for (const stage of division.stages) {
          expect(stage.i18nNameKey).toMatch(/^templates\./);
        }
      }
    }
  });

  // P1 group 3 (owner answer 2, 13 Dec 2026): version 2 gave wc32's knockout its seeding rules, so the organiser can start it
  // from the group stage. Every expectation here is the FIFA World Cup's own bracket, never read off the catalog or the code.
  // A qualifier is written "A1" (winner of group A) or "A2" (its runner-up).
  describe("wc32 — the knockout as drawn is the World Cup's", () => {
    const GROUPS = ["A", "B", "C", "D", "E", "F", "G", "H"];
    /** The round of 16, the two halves of the draw, each listed quarter-final by quarter-final. */
    const HALVES: string[][][] = [
      [["A1 v B2", "C1 v D2"], ["E1 v F2", "G1 v H2"]],
      [["B1 v A2", "D1 v C2"], ["F1 v E2", "H1 v G2"]],
    ];
    const tie = (pair: string) => pair.split(" v ").sort().join(" v ");

    /** The bracket a setup Generate draws before a match is played: the catalog's own take and placement, expanded and placed
     *  by the engine, paired and fed by the server's `generate`. Each line is named by the round-of-16 ties under it. */
    function drawnKnockout() {
      const wc32 = getTemplate("wc32")!;
      const [groups, knockout] = wc32.divisions[0]!.stages;
      const progression = knockout!.progression!;
      const poolKeys = GROUPS.slice(0, groups!.groups!);
      const pots = expandSources(progression.sources, () => ({ poolKeys }));
      const placed = placeDescriptors(pots, progression.placement, progression.map, knockout!.kind);
      const qualifierOf = new Map<string, string>(
        placed.map((p, i) => {
          if (p.descriptor.kind !== "group_rank") throw new Error(`not a group finisher: ${p.descriptor.kind}`);
          return [`slot:${i + 1}`, `${p.descriptor.pool}${p.descriptor.rank}`] as const;
        }),
      );
      const gen = generate(knockout!.kind, {}, placed.map((_, i) => ({ id: `slot:${i + 1}`, seed: i + 1, swiss_first_round: null })), new Map());
      const under = new Map<string, string[]>(); // extKey -> the round-of-16 ties that feed it
      for (const g of [...gen].sort((a, b) => a.roundNo - b.roundNo)) {
        if (g.roundNo === 1) under.set(g.extKey, [tie(`${qualifierOf.get(g.home!)} v ${qualifierOf.get(g.away!)}`)]);
        else under.set(g.extKey, [...under.get(g.homeFrom!.extKey)!, ...under.get(g.awayFrom!.extKey)!].sort());
      }
      const round = (n: number) => gen.filter((g) => g.roundNo === n).map((g) => under.get(g.extKey)!);
      return { gen, qualifiers: [...qualifierOf.values()].sort(), round };
    }
    const sorted = (lists: string[][]) => lists.map((l) => l.join(" | ")).sort();

    it("is version 2, takes the top 2 of each of 8 groups into 16 places, and waits for Confirm", () => {
      const wc32 = getTemplate("wc32")!;
      expect(wc32.version).toBe(2);
      const [groups, knockout] = wc32.divisions[0]!.stages;
      expect(wc32.divisions[0]!.stages.map((s) => s.kind)).toEqual(["group", "knockout"]);
      expect(groups!.groups).toBe(GROUPS.length);
      expect(groups!.progression).toBeUndefined(); // nothing precedes the group stage
      expect(knockout!.size).toBe(16);
      expect(knockout!.progression?.sources.map((s) => s.stage)).toEqual(["previous"]);
      expect(knockout!.progression?.sources[0]?.take).toEqual([{ kind: "topNPerGroup", n: 2 }]);
      expect(knockout!.progression?.timing).toBe("setup");
      expect(drawnKnockout().qualifiers).toEqual(GROUPS.flatMap((g) => [`${g}1`, `${g}2`]));
    });

    it("draws the eight round-of-16 ties: each group winner against the runner-up of its paired group", () => {
      const expected = HALVES.flat(2).map(tie).sort();
      expect(expected, "premise: eight ties").toHaveLength(8);
      expect(drawnKnockout().round(1).flat().sort()).toEqual(expected);
    });

    it("feeds the four quarter-finals and keeps the two halves of the draw apart until the final", () => {
      const drawn = drawnKnockout();
      expect(sorted(drawn.round(2))).toEqual(sorted(HALVES.flat().map((qf) => qf.map(tie).sort())));
      expect(sorted(drawn.round(3)), "the semi-finals are the two halves").toEqual(sorted(HALVES.map((half) => half.flat().map(tie).sort())));
      expect(drawn.gen.filter((g) => g.roundNo === 4), "one final").toHaveLength(1);
      expect(drawn.gen).toHaveLength(15);
    });

    it("two qualifiers from one group can only meet in the final", () => {
      const semis = drawnKnockout().round(3);
      expect(semis, "premise: two semi-finals").toHaveLength(2);
      let checked = 0;
      for (const g of GROUPS) {
        const halfOf = (q: string) => semis.findIndex((ties) => ties.some((t) => t.split(" v ").includes(q)));
        expect([halfOf(`${g}1`), halfOf(`${g}2`)].sort(), `group ${g}`).toEqual([0, 1]);
        checked++;
      }
      expect(checked).toBe(GROUPS.length);
    });
  });

  // P7/D1b — the 3 entries StageSeeding unlocked. Each pins `take`,
  // `placement`, and the map's slot count on the actual catalog object (not
  // a hand-copy), so a future catalog edit that silently reshapes the
  // seeding rules fails here.
  describe("euro24 — R16 seeded from the group stage", () => {
    it("R16's progression pins sources/take/placement/map/timing: 2 group qualifiers x 6 groups + 4 best-thirds = 16 slots", () => {
      const euro24 = getTemplate("euro24")!;
      const stages = euro24.divisions[0]!.stages;
      expect(stages.map((s) => s.kind)).toEqual(["group", "knockout"]);
      expect(stages[0]!.groups).toBe(6);
      expect(stages[0]!.progression).toBeUndefined(); // nothing precedes the group stage

      const r16 = stages[1]!;
      expect(r16.size).toBe(16); // 12 group qualifiers (topNPerGroup n=2 x 6 groups) + 4 best-thirds
      expect(r16.progression?.sources).toHaveLength(1); // one prior stage feeds this one
      expect(r16.progression?.sources[0]?.stage).toBe("previous");
      expect(r16.progression?.sources[0]?.take).toEqual([
        { kind: "topNPerGroup", n: 2 },
        { kind: "bestNth", nth: 3, count: 4 },
      ]);
      expect(r16.progression?.placement).toBe("seeded_map");
      expect(r16.progression?.timing).toBe("setup"); // fixtures exist from setup, not TBD-on-complete
      // Exactly the 4 best-third sources are explicitly mapped — the 12
      // group qualifiers fall into the remaining seats in natural order
      // (placeDescriptors' documented "remaining" fallback, stage-seeding.ts).
      expect(r16.progression?.map).toHaveLength(4);
      expect(r16.progression?.map).toEqual([
        { slot: "13", source: "best:1" },
        { slot: "14", source: "best:2" },
        { slot: "15", source: "best:3" },
        { slot: "16", source: "best:4" },
      ]);
    });

    it("documents the UEFA best-thirds simplification in its own description copy, in all 4 locales (deliberate, not silent)", () => {
      // The real UEFA best-thirds rule is a which-4-groups-qualified lookup
      // table (15 permutations) that a static {slot,source}[] map cannot
      // express — ranked-by-record is the documented simplification. Proven
      // by reading the ACTUAL dictionary string a reader would see (review
      // finding: asserting only the key's NAME stays green if the caveat
      // sentence is deleted from every locale — this reads the text).
      // Each assertion is that locale's OWN translated marker, not a
      // pasted-English check: a locale that ships the sentence in English
      // (or drops it) fails on ITS OWN row, not just en's.
      const euro24 = getTemplate("euro24")!;
      const key = euro24.i18n.descriptionKey;
      expect(key).toBe("templates.euro24.desc");
      const dicts: Record<string, Record<string, string>> = {
        en: uiEn as Record<string, string>,
        es: uiEs as Record<string, string>,
        fr: uiFr as Record<string, string>,
        nl: uiNl as Record<string, string>,
      };
      expect(dicts.en![key]).toContain("ranked by record, not the official slot-swap table");
      expect(dicts.es![key]).toContain("no por la tabla oficial de cruces");
      expect(dicts.fr![key]).toContain("pas selon le tableau officiel de tirage");
      expect(dicts.nl![key]).toContain("niet op het officiële loting-schema");
    });
  });

  describe("t20-super8 — a two-link progression chain (group -> Super 8 -> SF/F)", () => {
    it("pins both progression stages' sources/take/placement/timing, and that the first stage has none", () => {
      const t20 = getTemplate("t20-super8")!;
      const stages = t20.divisions[0]!.stages;
      expect(stages.map((s) => s.kind)).toEqual(["group", "group", "knockout"]);
      expect(stages[0]!.groups).toBe(4);
      expect(stages[0]!.progression).toBeUndefined();

      const super8 = stages[1]!;
      expect(super8.groups).toBe(2);
      expect(super8.progression?.sources).toHaveLength(1);
      expect(super8.progression?.sources[0]?.stage).toBe("previous");
      expect(super8.progression?.sources[0]?.take).toEqual([{ kind: "topNPerGroup", n: 2 }]);
      // Owner ruling (P1 G3): group-mates are drawn apart, A1 C1 B2 D2 | B1 D1 A2 C2 (super-groups-draw.test.ts runs the placement).
      expect(super8.progression?.placement).toBe("seeded_map");
      expect(super8.progression?.timing).toBe("setup");
      expect(super8.progression?.map?.map((m) => `${m.slot}:${m.source}`)).toEqual(["1:A1", "2:B1", "3:D1", "4:C1", "5:B2", "6:A2", "7:C2", "8:D2"]);

      const sfAndFinal = stages[2]!;
      expect(sfAndFinal.size).toBe(4);
      expect(sfAndFinal.progression?.sources).toHaveLength(1);
      expect(sfAndFinal.progression?.sources[0]?.stage).toBe("previous");
      expect(sfAndFinal.progression?.sources[0]?.take).toEqual([{ kind: "topNPerGroup", n: 2 }]);
      expect(sfAndFinal.progression?.placement).toBe("rank_order");
      expect(sfAndFinal.progression?.timing).toBe("setup");
    });
  });

  // D2a, review 2026-09-18 - `TemplateStage.config` is an untyped record that `effectiveStageConfig` spreads verbatim into
  // `stages.config`, so a `rules` key declared here reaches the column; `createFromTemplate` runs it through `validatedStageConfig` (the
  // sport's allowlist and the merged parse), so a bad one 400s on every instantiation. This is the half that fails in CI instead of in
  // production. W7a app PR B Task 5 (ruling 329): americano-night is the one template that declares stage rules - its one short set.
  const RULES_DECLARED_BY = ["americano-night"];
  it("RB7-S4 only the named templates declare per-stage match rules", () => {
    const offenders: string[] = [];
    for (const template of TEMPLATE_CATALOG)
      for (const division of template.divisions)
        for (const [i, stage] of division.stages.entries())
          if (stage.config && "rules" in stage.config && !RULES_DECLARED_BY.includes(template.key))
            offenders.push(`${template.key}/${division.i18nNameKey}/stage[${i}]`);
    expect(offenders).toEqual([]);
    // Non-vacuous: the catalog really does have stages to scan, and the named template really declares them.
    expect(TEMPLATE_CATALOG.flatMap((t) => t.divisions.flatMap((d) => d.stages)).length).toBeGreaterThan(0);
    const declaring = TEMPLATE_CATALOG.filter((t) => t.divisions.some((d) => d.stages.some((st) => st.config && "rules" in st.config)));
    expect(declaring.map((t) => t.key)).toEqual(RULES_DECLARED_BY);
  });

  it("RB7-S4 ruling 329 americano-night keeps doubles-noad-mtb10 and carries one short set in its stage rules, 3 courts, 7 rounds, 25-minute slots", () => {
    const tennis = builtinModules.find((m) => m.key === "tennis")!;
    const variants = tennis.variants as unknown as Record<string, { set?: unknown }>;
    const division = getTemplate("americano-night")!.divisions[0]!;
    expect(division.variantKey, "ruling 329: no new variant, the variant stands").toBe("doubles-noad-mtb10");
    expect(division.stages).toHaveLength(1);
    const stage = division.stages[0]!;
    const rules = (stage.config as { rules?: Record<string, unknown> }).rules;
    // The short set is the engine's own declaration (`short-sets`), never typed here.
    expect(rules?.set).toEqual(variants["short-sets"]!.set);
    expect(rules?.bestOf).toBe(1);
    // Task 1 row 10 / repin finding 3: best-of-1 beside the variant's match tie-break is refused (TN-CF-1), so the stage replaces the
    // variant's finalSet with "same" - the 4-4 case then plays the set's own tie-break, never a 10-point match tie-break.
    expect(rules?.finalSet).toBe("same");
    expect(stage.config).toMatchObject({ courtCount: 3, rounds: 7 });
    expect(stage.scheduleDefaults?.matchMinutes).toBe(25);
  });

  describe("league-playoff — league table into a page_playoff", () => {
    it("pins the page_playoff stage's progression: rankRange 1..4, rank_order, setup timing", () => {
      const lp = getTemplate("league-playoff")!;
      const stages = lp.divisions[0]!.stages;
      expect(stages.map((s) => s.kind)).toEqual(["league", "page_playoff"]);
      expect(stages[0]!.progression).toBeUndefined();

      const playoff = stages[1]!;
      expect(playoff.size).toBe(4);
      expect(playoff.progression?.sources).toHaveLength(1);
      expect(playoff.progression?.sources[0]?.stage).toBe("previous");
      expect(playoff.progression?.sources[0]?.take).toEqual([{ kind: "rankRange", from: 1, to: 4 }]);
      expect(playoff.progression?.placement).toBe("rank_order");
      expect(playoff.progression?.timing).toBe("setup");
    });
  });

  // W5 X-BD-3 (rulebook RB5-S2; owner S1, 2026-11-06): the "T20 Super 8" shape generalised to any sport and any field
  // that divides cleanly, so every group_group_ko cell has an organiser path.
  describe("super-groups — the sport-agnostic two-tier groups template (X-BD-3)", () => {
    // The rule's own numbers (brief, Task 15): pools of 4, and the field sizes the card offers.
    const POOL_SIZE = 4;
    const COUNT_OPTIONS = [12, 16, 24, 32];

    it("X-BD-3 super-groups is t20-super8's shape (group, group, knockout) with no sport, variant or kind of its own", () => {
      // differential: today no such template
      const t = getTemplate("super-groups");
      expect(t).not.toBeNull();
      const d = t!.divisions[0]!;
      expect([d.sportKey, d.variantKey, d.entrantKind]).toEqual(["any", "any", "any"]);
      expect(d.stages.map((s) => s.kind)).toEqual(getTemplate("t20-super8")!.divisions[0]!.stages.map((s) => s.kind));
      expect(d.entrantCount).toBe(16);
      expect(d.entrantCountOptions).toEqual(COUNT_OPTIONS);
      expect(d.cfgOverrides).toBeUndefined(); // a sport's rule would be a rule for every sport
      expect(d.tiebreakers).toBeUndefined();
    });

    it("X-BD-3 every count option divides into pools of 4, and its second tier into whole groups", () => {
      const t = getTemplate("super-groups")!;
      let checked = 0;
      for (const count of COUNT_OPTIONS) {
        const r = resolveTemplate(t, { sportKey: "football", variantKey: "11-a-side", entrantKind: "team", entrantCount: count });
        expect(r.ok, String(count)).toBe(true);
        if (!r.ok) continue;
        const [first, second, knockout] = r.template.divisions[0]!.stages;
        expect(count % POOL_SIZE, `${count} entrants`).toBe(0);
        expect(first!.groups, `${count} entrants`).toBe(count / POOL_SIZE);
        // The top 2 of every first-tier pool feed the second tier, two groups of count/4 each (t20-super8's own shape).
        const fed = first!.groups! * 2;
        expect(fed % second!.groups!, `${count} entrants`).toBe(0);
        expect(fed / second!.groups!).toBe(count / POOL_SIZE);
        expect(knockout!.size).toBe(4);
        checked++;
      }
      expect(checked).toBe(COUNT_OPTIONS.length);
      expect(checked).toBeGreaterThan(0);
    });

    it("X-BD-3 a count outside the offered options is refused by name", () => {
      const t = getTemplate("super-groups")!;
      let refused = 0;
      for (const count of [0, 1, 4, 7, 8, 10, 15, 17, 20, 33, 64]) {
        const r = resolveTemplate(t, { sportKey: "football", variantKey: "11-a-side", entrantKind: "team", entrantCount: count });
        expect(r, String(count)).toMatchObject({ ok: false, code: "TEMPLATE_COUNT_NOT_OFFERED" });
        refused++;
      }
      expect(refused).toBe(11);
    });

    it("X-BD-3 every offered count leaves the second tier's pools larger than the take, so the second tier eliminates someone (8 was dropped for this)", () => {
      // The options and the take are read from the catalog entry itself, never typed here: a change to either moves this test.
      const d = getTemplate("super-groups")!.divisions[0]!;
      const take = d.stages[1]!.progression!.sources[0]!.take[0] as { kind: string; n: number };
      expect(take.kind).toBe("topNPerGroup");
      const options = d.entrantCountOptions!;
      const poolSize = d.stages[0]!.poolSize!;
      const secondGroups = d.stages[1]!.groups!;
      expect(poolSize, "the first tier is sized by its pools").toBeGreaterThan(0);
      expect(secondGroups, "the second tier has a group count").toBeGreaterThan(0);
      // Each second-tier pool holds (first-tier pools x take) / second-tier groups entrants.
      const tierTwoPool = (count: number) => ((count / poolSize) * take.n) / secondGroups;
      let checked = 0;
      for (const count of options) {
        const secondTierPool = tierTwoPool(count);
        expect(secondTierPool, `${count} entrants: a pool of ${secondTierPool} with a take of ${take.n} cuts nobody`).toBeGreaterThan(take.n);
        checked++;
      }
      expect(checked).toBe(options.length);
      expect(checked).toBeGreaterThan(0);
      // The default is offered, and the smallest option is the smallest field that passes (12 -> pools of 3 > 2).
      expect(options).toContain(d.entrantCount);
      expect(tierTwoPool(Math.min(...options))).toBeGreaterThan(take.n);
    });

    it("X-BD-3 t20-super8 is byte-identical", () => {
      // pin, no defect expected: the file as committed before W5 touched the catalog, minus the deleted suggestedCourtTags key
      // (2026-12-07 owner ruling; re-pinned), and the Super 8 draw that keeps group-mates apart, version 2 (P1 G3; re-pinned).
      const bytes = readFileSync(join(__dirname, "..", "catalog", "t20-super8.json"));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe("eb7b7a0dd1d753f49cf562daa01edded427ad65ca5e3b521981dcdd57621e291");
      // And with no choice a fixed template resolves to itself: the very object, so every existing create is unchanged.
      const t20 = getTemplate("t20-super8")!;
      const r = resolveTemplate(t20, undefined);
      expect(r.ok && r.template === t20).toBe(true);
    });
  });
});
