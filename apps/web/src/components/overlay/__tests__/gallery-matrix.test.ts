// The gallery's cell matrix and its moment samples (R2007 step 5.1; spec 2026-10-15 §4.8).
//
// Every expected count is computed from the DECLARATIONS — `MOMENT_RULES`, `OVERLAY_SCENES`, `GALLERY_SNAPSHOT_KINDS`,
// `designsOf` (the sport's ONE design, through `designFor` — per-sport overlay T1: the cells are per design, no longer per
// template) — never from `galleryMatrix`'s own output, and every sweep prints what it checked and fails on 0.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MOMENT_RULES, momentsFor } from "@/lib/overlay-moments";
import { t } from "@/lib/i18n-runtime";
import type { OverlayMsg } from "@/lib/overlay-model";
import { OVERLAY_SPORT_KEYS } from "../overlay-tokens";
import { OVERLAY_SCENES, SPONSOR_CAROUSEL_SCENES, type OverlaySceneDef } from "../overlay-scenes";
import { DESIGN_BY_SPORT, designFor } from "../designs";

/** The designs a sport's cells are drawn in: exactly one, `designFor(sport)`. A list so each count below reads as
 *  "per design", the sweep it was when a sport had several templates. */
const designsOf = (sport: string) => [designFor(sport)];
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER } from "@/lib/sponsor-plan";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { SPONSOR_STYLES } from "@/lib/sponsor-styles";
import { forEachSport } from "@seazn/engine/testkit";
import { engineEntrantKinds } from "@/lib/__tests__/_engine-entrant-kinds";
import { BOX_NAME_MAX_CHARS } from "@/lib/public-site";
import { CLOCK_GOAL_BREAK_CARDS } from "../designs/clock-goal/break-cards";
import { builtinModules } from "@seazn/engine/sports";
import { BoardgameResult, DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";
import { declaresToss } from "@/lib/overlay-toss";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "../designs/other/other-design";
import { CLUB_PREVIEW_SPONSORS } from "@/server/stream-club-score";
import { SPONSOR_SHORT_CODE_PATTERN } from "@/lib/sponsor-short-code";
import {
  GALLERY_CARD_KINDS,
  GALLERY_CARD_SAMPLES,
  GALLERY_CAROUSEL_SPORTS,
  GALLERY_MOMENT_SAMPLES,
  GALLERY_RESULT_VARIANT_SPORTS,
  GALLERY_SNAPSHOT_KINDS,
  GALLERY_SPONSOR_CARDS,
  GALLERY_SPONSOR_FACE_SPORTS,
  GALLERY_SPONSOR_WITNESS_ID,
  GALLERY_SIDE_VARIANTS,
  GALLERY_STATE_KINDS,
  GALLERY_STATE_SAMPLES,
  GROUP12_SPORTS,
  GROUP3_SPORTS,
  BREAK_KINDS_BY_SPORT,
  breakCardSampleId,
  intervalSampleId,
  designDrawsState,
  galleryCells,
  galleryMatrix,
  gallerySponsorPlan,
  type ResultVariant,
} from "../gallery-matrix";

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../dictionaries/en/public.json"), "utf8"));
const msg: OverlayMsg = (key, vars) => t(DICT, key, vars);
const NAMES = ["MKR", "NOR"] as const;

describe("GALLERY_MOMENT_SAMPLES — exact coverage of MOMENT_RULES", () => {
  it("every (sport, rule key) has a sample, and cricket.ball has three (six, four, wicket)", () => {
    let entries = 0;
    for (const [sport, rules] of Object.entries(MOMENT_RULES)) {
      for (const ruleKey of Object.keys(rules)) {
        entries++;
        const covering = GALLERY_MOMENT_SAMPLES.filter((s) => s.sportKey === sport && s.ruleKey === ruleKey);
        expect(covering.length, `${sport} / ${ruleKey} has no sample`).toBeGreaterThan(0);
      }
    }
    const balls = GALLERY_MOMENT_SAMPLES.filter((s) => s.sportKey === "cricket" && s.ruleKey === "cricket.ball");
    expect(balls).toHaveLength(3);
    console.log(`rule entries covered: ${entries}, samples: ${GALLERY_MOMENT_SAMPLES.length}`);
    expect(entries, "anti-vacuity: no rule entry").toBeGreaterThan(0);
    expect(GALLERY_MOMENT_SAMPLES.length, "anti-vacuity: no sample").toBeGreaterThan(0);
  });

  it("every sample names a rule that exists — no sample for a rule the overlay does not have", () => {
    for (const s of GALLERY_MOMENT_SAMPLES) {
      expect(MOMENT_RULES[s.sportKey]?.[s.ruleKey], `${s.id}: ${s.sportKey} / ${s.ruleKey}`).toBeDefined();
    }
  });

  it("sample ids are unique", () => {
    const ids = GALLERY_MOMENT_SAMPLES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every sample FIRES through its own rule and through the real momentsFor", () => {
    let fired = 0;
    for (const s of GALLERY_MOMENT_SAMPLES) {
      const own = MOMENT_RULES[s.sportKey]![s.ruleKey]!.fn(s.event, { msg, sportKey: s.sportKey, sides: NAMES });
      expect(own, `${s.id}: its own rule (${s.ruleKey}) returned nothing`).not.toBeNull();
      const moments = momentsFor(s.sportKey, [s.event], s.event.seq - 1, msg, NAMES);
      expect(moments.length, `${s.id}: momentsFor raised nothing`).toBeGreaterThan(0);
      fired++;
    }
    console.log(`samples fired: ${fired}`);
    expect(fired).toBe(GALLERY_MOMENT_SAMPLES.length);
    expect(fired, "anti-vacuity").toBeGreaterThan(0);
  });

  it("cricket's three yield the SIX, FOUR and OUT headlines", () => {
    const headlines = GALLERY_MOMENT_SAMPLES.filter((s) => s.sportKey === "cricket" && s.ruleKey === "cricket.ball")
      .map((s) => momentsFor("cricket", [s.event], s.event.seq - 1, msg, NAMES)[0]?.headline)
      .sort();
    expect(headlines).toEqual(
      [msg("overlay.moment.six"), msg("overlay.moment.four"), msg("overlay.moment.out")].sort(),
    );
  });
});

describe("galleryMatrix — the size, from the declarations", () => {
  const VARIANTS: ResultVariant[] = GALLERY_RESULT_VARIANT_SPORTS.flatMap((sportKey) => [
    { status: "forfeited", sportKey },
    { status: "abandoned", sportKey },
  ]);

  it("plain + moment + variant + sponsor + carousel + (G7) state, side-variant and sponsor-at-break cells: the total is the sum of the declarations, keys unique", () => {
    const cells = galleryMatrix(
      designFor,
      OVERLAY_SPORT_KEYS,
      OVERLAY_SCENES,
      GALLERY_MOMENT_SAMPLES,
      VARIANTS,
      GALLERY_CAROUSEL_SPORTS,
      GALLERY_SPONSOR_FACE_SPORTS,
      GALLERY_CARD_SAMPLES,
      GALLERY_STATE_SAMPLES,
      GALLERY_SIDE_VARIANTS,
      SPONSOR_TIERS,
    );
    const firing = OVERLAY_SCENES.filter((s) => s.momentsFire).length;
    const carouselScenes = OVERLAY_SCENES.filter((s) => SPONSOR_CAROUSEL_SCENES.includes(s.id)).length;
    let expected = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      expected += designsOf(sport).length * OVERLAY_SCENES.length * GALLERY_SNAPSHOT_KINDS.length;
      // R4 S7 / T8: design × sport × EVERY look (`SPONSOR_STYLES`, the chip included; spec 2026-10-27 §3.5), plus the plain face's (m3).
      const faces = (GALLERY_SPONSOR_FACE_SPORTS as readonly string[]).includes(sport) ? GALLERY_SPONSOR_CARDS.length : 1;
      expected += designsOf(sport).length * SPONSOR_STYLES.length * faces;
      // T8: one lockup cell per sport and design (the title sponsor's "presented by" plate, always on).
      expected += designsOf(sport).length;
    }
    // T8: a card sample's cell exists iff its sport's design DRAWS that card (`SportDesign.draws`), read off the design.
    // G7: a break card is one sample per break kind, and a cell only where the design still cards that kind.
    for (const c of GALLERY_CARD_SAMPLES) {
      for (const def of designsOf(c.sportKey)) if (def.draws.includes(c.kind) && (c.breakKind === undefined || def.breakCards.includes(c.breakKind))) expected += 1;
    }
    for (const s of GALLERY_MOMENT_SAMPLES) expected += designsOf(s.sportKey).length * firing;
    for (const v of VARIANTS) expected += designsOf(v.sportKey).length;
    for (const sport of GALLERY_CAROUSEL_SPORTS) expected += designsOf(sport).length * carouselScenes;
    expect(carouselScenes, "premise: the shipped scenes carry the carousel somewhere").toBeGreaterThan(0);
    // G7: a state cell exists iff its design draws that state (`designDrawsState`, pinned apart below); a side-variant cell per sport the
    // variant declares (`sports`, tied to the engine's entrant kinds below); a sponsor-at-break cell per carded break kind × tier.
    let stateCells = 0;
    let sideCells = 0;
    let breakSponsorCells = 0;
    for (const s of GALLERY_STATE_SAMPLES) for (const def of designsOf(s.sportKey)) if (designDrawsState(def, s)) stateCells++;
    for (const v of GALLERY_SIDE_VARIANTS) for (const sport of OVERLAY_SPORT_KEYS) if (v.sports.includes(sport)) sideCells += designsOf(sport).length;
    for (const sport of OVERLAY_SPORT_KEYS) for (const def of designsOf(sport)) breakSponsorCells += def.breakCards.length * SPONSOR_TIERS.length;
    expected += stateCells + sideCells + breakSponsorCells;
    console.log(`G7 cells: state ${stateCells}, side-variant ${sideCells}, sponsor-at-break ${breakSponsorCells}`);
    expect(Math.min(stateCells, sideCells, breakSponsorCells), "anti-vacuity: every G7 family has cells").toBeGreaterThan(0);
    console.log(`cells: ${cells.length}, expected from the declarations: ${expected}`);
    expect(expected, "anti-vacuity").toBeGreaterThan(0);
    expect(cells).toHaveLength(expected);
    expect(new Set(cells.map((c) => c.key)).size).toBe(cells.length);
  });

  it("each cell kind carries exactly its own fields", () => {
    const cells = galleryCells(designFor, VARIANTS);
    const kinds = { plain: 0, moment: 0, variant: 0, sponsor: 0, carousel: 0, card: 0, lockup: 0 };
    const cardIds = GALLERY_SPONSOR_CARDS.map((c) => c.id);
    for (const c of cells) {
      const own = [c.momentSampleId !== null, c.resultStatus !== null, c.sponsorSlot !== null, c.carousel, c.cardSampleId !== null, c.lockup, c.stateSampleId !== null, c.sideVariant !== null, c.sponsorTier !== null].filter(Boolean);
      expect(own.length, `${c.key}: at most one kind`).toBeLessThanOrEqual(1);
      expect(c.sponsorCard === null, `${c.key}: a card id exactly on sponsor cells`).toBe(c.sponsorSlot === null);
      if (c.sponsorSlot !== null) {
        kinds.sponsor++;
        expect(cardIds, c.key).toContain(c.sponsorCard);
        expect(c.scene, c.key).toBe("live");
        expect(c.snapshot, c.key).toBe("live");
        expect(Object.keys(designFor(c.sportKey).sponsorSlots), c.key).toContain(c.sponsorSlot);
      } else if (c.carousel) {
        kinds.carousel++;
        expect(SPONSOR_CAROUSEL_SCENES, c.key).toContain(c.scene);
        expect(GALLERY_CAROUSEL_SPORTS as readonly string[], c.key).toContain(c.sportKey);
        // Starting soon is before the match: the warming snapshot (its match card shows the start); otherwise live.
        expect(c.snapshot, c.key).toBe(c.scene === "starting" ? "warming" : "live");
      } else if (c.cardSampleId !== null) {
        kinds.card++;
        expect(c.scene, c.key).toBe("live");
        expect(c.snapshot, c.key).toBe("live");
        const sample = GALLERY_CARD_SAMPLES.find((x) => x.id === c.cardSampleId);
        expect(sample?.sportKey, c.key).toBe(c.sportKey);
        expect(designFor(c.sportKey).draws, `${c.key}: the design draws the card the cell shows`).toContain(sample?.kind);
        if (sample?.breakKind !== undefined) expect(designFor(c.sportKey).breakCards, `${c.key}: the design cards the break kind`).toContain(sample.breakKind);
      } else if (c.lockup) {
        kinds.lockup++;
        expect(c.scene, c.key).toBe("live");
        expect(c.snapshot, c.key).toBe("live");
      } else if (c.momentSampleId !== null) {
        kinds.moment++;
        expect(c.snapshot, c.key).toBe("live");
        expect(c.resultStatus, c.key).toBeNull();
        expect(GALLERY_MOMENT_SAMPLES.find((s) => s.id === c.momentSampleId)?.sportKey, c.key).toBe(c.sportKey);
      } else if (c.resultStatus !== null) {
        kinds.variant++;
        expect(c.snapshot, c.key).toBe("ended");
        expect(c.scene, c.key).toBe("live");
      } else {
        kinds.plain++;
        expect(GALLERY_SNAPSHOT_KINDS, c.key).toContain(c.snapshot);
      }
      expect(designsOf(c.sportKey).map((d) => d.id), c.key).toContain(c.designId);
    }
    console.log(`plain: ${kinds.plain}, moment: ${kinds.moment}, variant: ${kinds.variant}, sponsor: ${kinds.sponsor}, carousel: ${kinds.carousel}, card: ${kinds.card}, lockup: ${kinds.lockup}`);
    expect(kinds.card, "anti-vacuity: cricket's design draws cards").toBeGreaterThan(0);
    expect(kinds.lockup, "one lockup cell per sport").toBe(OVERLAY_SPORT_KEYS.length);
    expect(kinds.plain).toBeGreaterThan(0);
    expect(kinds.moment).toBeGreaterThan(0);
    expect(kinds.sponsor).toBeGreaterThan(0);
    expect(kinds.carousel).toBeGreaterThan(0);
    expect(kinds.variant).toBe(VARIANTS.reduce((n, v) => n + designsOf(v.sportKey).length, 0));
  });

  it("galleryCells is galleryMatrix over the shipped sports, scenes, samples and carousel sports", () => {
    expect(galleryCells(designFor, VARIANTS)).toEqual(
      galleryMatrix(
        designFor,
        OVERLAY_SPORT_KEYS,
        OVERLAY_SCENES,
        GALLERY_MOMENT_SAMPLES,
        VARIANTS,
        GALLERY_CAROUSEL_SPORTS,
        GALLERY_SPONSOR_FACE_SPORTS,
        GALLERY_CARD_SAMPLES,
        GALLERY_STATE_SAMPLES,
        GALLERY_SIDE_VARIANTS,
        SPONSOR_TIERS,
      ),
    );
  });

  it("the empty case: no sports, no samples, no variants, no carousel sports → no cells", () => {
    expect(galleryMatrix(designFor, [], OVERLAY_SCENES, [], [], [])).toEqual([]);
  });
});

describe("decision 8 (D14) — a scene's momentsFire is the one authority for moment cells", () => {
  it("a scene that does not fire gets plain cells but NO moment cell", () => {
    const scenes: OverlaySceneDef[] = [
      { id: "live", labelKey: "stream.scene.live", momentsFire: true },
      { id: "held", labelKey: "stream.scene.live", momentsFire: false },
    ];
    const cells = galleryMatrix(designFor, OVERLAY_SPORT_KEYS, scenes, GALLERY_MOMENT_SAMPLES, [], []);
    const moments = cells.filter((c) => c.momentSampleId !== null);
    expect(moments.length, "anti-vacuity").toBeGreaterThan(0);
    for (const c of moments) expect(c.scene, c.key).toBe("live");
    const held = cells.filter((c) => (c.scene as string) === "held");
    expect(held.length, "the held scene still has its plain cells").toBeGreaterThan(0);
    expect(held.filter((c) => c.momentSampleId !== null)).toHaveLength(0);
  });

  it("for every shipped scene, its moment cells number momentsFire ? the samples' template count : 0", () => {
    const cells = galleryCells(designFor, []);
    const perScene = GALLERY_MOMENT_SAMPLES.reduce((n, s) => n + designsOf(s.sportKey).length, 0);
    let scenes = 0;
    let firing = 0;
    for (const scene of OVERLAY_SCENES) {
      scenes++;
      if (scene.momentsFire) firing++;
      const got = cells.filter((c) => c.scene === scene.id && c.momentSampleId !== null).length;
      expect(got, scene.id).toBe(scene.momentsFire ? perScene : 0);
    }
    console.log(`scenes checked: ${scenes}, moment-firing: ${firing}`);
    expect(scenes, "anti-vacuity").toBeGreaterThan(0);
    expect(firing, "anti-vacuity").toBeGreaterThan(0);
  });
});

describe("R4 S7 — the sponsor cells (spec 2026-10-27 §3.5: template × sport × slot) and the carousel cells", () => {
  it("every template × sport × declared slot has one full-face (title) cell; the face sports one cell per OTHER gallery card too (plain face, witness)", () => {
    const cells = galleryCells(designFor, []);
    const [full, plain] = GALLERY_SPONSOR_CARDS;
    const witness = GALLERY_SPONSOR_CARDS.find((c) => c.id === GALLERY_SPONSOR_WITNESS_ID);
    expect(witness, "premise: the witness is a gallery card").toBeDefined();
    let checked = 0;
    let extraChecked = 0;
    const witnessTemplates = new Set<string>();
    for (const sport of OVERLAY_SPORT_KEYS) {
      const faceSport = (GALLERY_SPONSOR_FACE_SPORTS as readonly string[]).includes(sport);
      for (const def of designsOf(sport)) {
        for (const slot of Object.keys(def.sponsorSlots)) {
          const at = (id: string) => cells.filter((c) => c.designId === def.id && c.sportKey === sport && c.sponsorSlot === slot && c.sponsorCard === id);
          expect(at(full!.id), `${def.id} × ${sport} × ${slot}: full face`).toHaveLength(1);
          for (const other of GALLERY_SPONSOR_CARDS.slice(1)) {
            expect(at(other.id), `${def.id} × ${sport} × ${slot}: ${other.id}`).toHaveLength(faceSport ? 1 : 0);
            if (faceSport) extraChecked++;
          }
          if (faceSport) witnessTemplates.add(`${def.id}|${slot}`);
          checked++;
        }
      }
    }
    console.log(`sponsor cells checked: ${checked} slots, ${extraChecked} other-card cells`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    expect(extraChecked, "anti-vacuity: the other faces").toBeGreaterThan(0);
    expect(cells.filter((c) => c.sponsorSlot !== null)).toHaveLength(checked + extraChecked);
    // Round 2: the witness reaches EVERY template's EVERY slot (check 9 holds it cut on each).
    const designs = [...new Set([...Object.values(DESIGN_BY_SPORT)])];
    const everySlot = [...new Set(designs.flatMap((def) => Object.keys(def.sponsorSlots).map((slot) => `${def.id}|${slot}`)))];
    expect([...witnessTemplates].sort()).toEqual(everySlot.sort());
    // Premise (m3): the second gallery card IS the plain face — no logo, no short code.
    expect(plain!.logoUrl).toBeNull();
    expect(plain!.shortCode).toBeUndefined();
    expect(full!.logoUrl).not.toBeNull();
    expect(full!.shortCode).toBeDefined();
  });

  it("carousel cells: every template of each carousel sport, once per carousel scene — and only there", () => {
    const cells = galleryCells(designFor, []);
    let checked = 0;
    for (const sport of GALLERY_CAROUSEL_SPORTS) {
      for (const def of designsOf(sport)) {
        for (const scene of OVERLAY_SCENES) {
          const hits = cells.filter((c) => c.carousel && c.designId === def.id && c.sportKey === sport && c.scene === scene.id);
          expect(hits, `${def.id} × ${sport} × ${scene.id}`).toHaveLength(SPONSOR_CAROUSEL_SCENES.includes(scene.id) ? 1 : 0);
          checked++;
        }
      }
    }
    console.log(`carousel (template × sport × scene) combinations checked: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });

  it("the empty case: no carousel sports, or no carousel scene in the list → no carousel cell", () => {
    expect(galleryMatrix(designFor, OVERLAY_SPORT_KEYS, OVERLAY_SCENES, [], [], []).filter((c) => c.carousel)).toEqual([]);
    const live = OVERLAY_SCENES.filter((s) => s.id === "live");
    expect(galleryMatrix(designFor, [], live, [], [], GALLERY_CAROUSEL_SPORTS)).toEqual([]);
  });

  it("gallerySponsorPlan: the REAL planner's plan — one airing in the slot's own look, naming the 43-character card", () => {
    // T4 (R10): the look follows the card's TIER, so every look (`SPONSOR_STYLES`, the one list) is a cell, its card a
    // tier that airs in it; the gallery's sample break is a minor (an over's end), so the hold is the minor's.
    let checked = 0;
    for (const style of SPONSOR_STYLES) {
      const plan = gallerySponsorPlan(style);
      expect(plan?.airings, style).toHaveLength(1);
      const airing = plan!.airings[0]!;
      expect(airing.style).toBe(style);
      expect(airing.holdMs).toBe(SPONSOR_HOLD_MS_BY_SIZE.minor);
      const card = plan!.cards.find((c) => c.id === airing.cardId);
      expect(card && SPONSOR_STYLE_BY_TIER[card.tier], `${style}: the card's tier airs in this look`).toBe(style);
      expect(card?.name, "the brief's 43-character name").toHaveLength(43);
      expect(card?.shortCode ?? "", "R7: a printable code").toMatch(SPONSOR_SHORT_CODE_PATTERN);
      checked++;
    }
    expect(checked, "anti-vacuity: every look").toBe(SPONSOR_STYLES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("gallerySponsorPlan(style, gold): the airing names the gold card — the only card in the plan", () => {
    const gold = GALLERY_SPONSOR_CARDS[1]!;
    for (const style of SPONSOR_STYLES) {
      const plan = gallerySponsorPlan(style, gold.id);
      expect(plan, style).not.toBeNull();
      expect(plan!.airings.map((a) => a.cardId), style).toEqual([gold.id]);
      expect(plan!.cards.map((c) => c.id)).toEqual([gold.id]);
    }
    expect(() => gallerySponsorPlan("banner", "no-such-card"), "a card the gallery does not hold is refused by name").toThrow(
      /no gallery card no-such-card|airing/,
    );
  });

  it("gallerySponsorPlan(style, id, CLUB_PREVIEW_SPONSORS) airs that sample card: the cards argument is the plan's source (T7, m6-6)", () => {
    let checked = 0;
    for (const card of CLUB_PREVIEW_SPONSORS) {
      const style = SPONSOR_STYLE_BY_TIER[card.tier];
      const plan = gallerySponsorPlan(style, card.id, CLUB_PREVIEW_SPONSORS);
      expect(plan?.airings.map((a) => a.cardId), card.name).toEqual([card.id]);
      expect(plan?.airings[0]?.style, card.name).toBe(style);
      expect(plan?.cards.map((c) => c.name), card.name).toEqual([card.name]);
      checked++;
    }
    expect(checked, "anti-vacuity: one per tier").toBe(SPONSOR_TIERS.length);
    // The gallery's own cards stay the default: a sample card is not one of them, so without `cards` it is refused by name.
    expect(() => gallerySponsorPlan("banner", CLUB_PREVIEW_SPONSORS[0]!.id)).toThrow(/no gallery card/);
    // The carousel's plan takes the same argument: every card it was given, no airing.
    const carousel = gallerySponsorPlan(null, CLUB_PREVIEW_SPONSORS[0]!.id, CLUB_PREVIEW_SPONSORS);
    expect(carousel?.airings).toEqual([]);
    expect(carousel?.cards.map((c) => c.id)).toEqual(CLUB_PREVIEW_SPONSORS.map((c) => c.id));
  });

  it("gallerySponsorPlan(null): the carousel's plan — every gallery card, all ticked, no airing", () => {
    const plan = gallerySponsorPlan(null);
    expect(plan?.airings).toEqual([]);
    expect(plan?.cards.map((c) => c.id)).toEqual(GALLERY_SPONSOR_CARDS.map((c) => c.id));
    expect(GALLERY_SPONSOR_CARDS.every((c) => c.onStream)).toBe(true);
    expect(GALLERY_SPONSOR_CARDS.length, "anti-vacuity: the carousel has two cards to rotate").toBeGreaterThan(1);
  });
});

// Per-sport overlay T8 (plan Task 8): the gallery is design × sport × scene × state. Every expected number below is read
// from a declaration — the engine's sport registry, `OVERLAY_SCENES`, `GALLERY_SNAPSHOT_KINDS`, the design's own `draws`,
// the tier → look table — never from `galleryCells`' own output.
describe("T8 — design × sport × scene × state", () => {
  const isPlain = (c: {
    momentSampleId: unknown;
    resultStatus: unknown;
    sponsorSlot: unknown;
    carousel: boolean;
    cardSampleId: unknown;
    lockup: boolean;
    stateSampleId: unknown;
    sideVariant: unknown;
    sponsorTier: unknown;
  }) =>
    c.momentSampleId === null &&
    c.resultStatus === null &&
    c.sponsorSlot === null &&
    !c.carousel &&
    c.cardSampleId === null &&
    !c.lockup &&
    c.stateSampleId === null &&
    c.sideVariant === null &&
    c.sponsorTier === null;

  it("every sport × its design × every scene × every state has a cell, counted", () => {
    const cells = galleryCells(designFor, []);
    let checked = 0;
    const visited = forEachSport(({ module }) => {
      const def = designFor(module.key);
      for (const scene of OVERLAY_SCENES) {
        for (const snapshot of GALLERY_SNAPSHOT_KINDS) {
          const hits = cells.filter(
            (c) => isPlain(c) && c.designId === def.id && c.sportKey === module.key && c.scene === scene.id && c.snapshot === snapshot,
          );
          expect(hits, `${module.key} × ${def.id} × ${scene.id} × ${snapshot}`).toHaveLength(1);
          checked++;
        }
      }
    });
    console.log(`sports: ${visited}, plain cells checked: ${checked}`);
    expect(visited, "anti-vacuity: the registry's sports").toBe(builtinModules.length);
    expect(checked, "count === product").toBe(builtinModules.length * OVERLAY_SCENES.length * GALLERY_SNAPSHOT_KINDS.length);
    expect(checked).toBeGreaterThan(0);
    // Nothing else plain: the whole plain family IS the product, so no sport, scene or state is drawn twice.
    expect(cells.filter(isPlain)).toHaveLength(checked);
  });

  it("every sport the engine registers is a sport the gallery draws — and the gallery draws no other", () => {
    expect([...OVERLAY_SPORT_KEYS].sort()).toEqual(builtinModules.map((m) => m.key).sort());
  });

  it("every look a tier airs in has a sponsor cell for every sport — chip (the partner's) included", () => {
    const cells = galleryCells(designFor, []);
    const looks = [...new Set(SPONSOR_TIERS.map((tier) => SPONSOR_STYLE_BY_TIER[tier]))];
    expect(looks, "premise: the partner tier airs in the chip").toContain("chip");
    expect([...looks].sort(), "every look is one a tier airs in").toEqual([...SPONSOR_STYLES].sort());
    let checked = 0;
    forEachSport(({ module }) => {
      for (const look of looks) {
        const hits = cells.filter((c) => c.sportKey === module.key && c.sponsorSlot === look && c.sponsorCard === GALLERY_SPONSOR_CARDS[0]!.id);
        expect(hits, `${module.key} × ${look}`).toHaveLength(1);
        checked++;
      }
    });
    expect(checked, "anti-vacuity").toBe(builtinModules.length * looks.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the lockup: one cell per sport, drawn live, in the sport's own design", () => {
    const cells = galleryCells(designFor, []).filter((c) => c.lockup);
    let checked = 0;
    forEachSport(({ module }) => {
      const mine = cells.filter((c) => c.sportKey === module.key);
      expect(mine, module.key).toHaveLength(1);
      expect(mine[0]!.designId).toBe(designFor(module.key).id);
      checked++;
    });
    expect(checked, "anti-vacuity").toBe(builtinModules.length);
  });

  it("the clock-and-goal design's three sports, the set design's four and the other design's carrom each get ONE break-card cell PER carded break kind, and no other sport does", () => {
    const cells = galleryCells(designFor, []).filter((c) => c.cardSampleId !== null && c.cardSampleId.includes("-break-card-"));
    // The expected sports are the designs' own declaration: every sport whose design draws a break card.
    const drawing = builtinModules.map((m) => m.key).filter((key) => designFor(key).draws.includes("break-card")).sort();
    expect(drawing, "premise: football, hockey, ice hockey, the four set sports and carrom (H9) draw break cards").toEqual(["badminton", "carrom", "football", "hockey", "icehockey", "tabletennis", "tennis", "volleyball"]);
    expect([...new Set(cells.map((c) => c.sportKey))].sort()).toEqual(drawing);
    let expected = 0;
    for (const sport of drawing) {
      const def = designFor(sport);
      const mine = cells.filter((c) => c.sportKey === sport);
      // The engine's own declaration bounds the axis: every kind the design cards is a kind the sport's module declares a natural break for.
      const declared = (builtinModules.find((m) => m.key === sport)!.naturalBreaks?.kinds ?? []).map((k) => k.kind);
      expect(def.breakCards.length, `${sport}: its design cards at least one break`).toBeGreaterThan(0);
      for (const kind of def.breakCards) {
        expect(declared, `${sport}: the engine declares ${kind}`).toContain(kind);
        expect(mine.filter((c) => c.cardSampleId === breakCardSampleId(sport, kind)), `${sport} × ${kind}`).toHaveLength(1);
        expected++;
      }
      expect(mine, `${sport}: one cell per carded kind, none other`).toHaveLength(def.breakCards.length);
    }
    for (const cell of cells) {
      expect(cell.designId, cell.key).toBe(designFor(cell.sportKey).id);
      expect(cell.scene, `${cell.key}: over the live scene`).toBe("live");
    }
    console.log(`break-card cells: ${cells.length}`);
    expect(expected, "anti-vacuity").toBeGreaterThan(0);
    expect(cells).toHaveLength(expected);
  });

  it("cricket cells include over card, batter card, innings card, toss, each sponsor style and each match-screen case", () => {
    const cells = galleryCells(designFor, []).filter((c) => c.sportKey === "cricket");
    expect(cells.length, "anti-vacuity: cricket has cells").toBeGreaterThan(0);
    // The cards: one cell per card the cricket design DRAWS (its own declaration), named by the sample's kind.
    // Every card kind but the break card (the clock-and-goal design's, groups 1-2 G4b: cricket's design does not draw it).
    const cricketKinds = GALLERY_CARD_KINDS.filter((kind) => kind !== "break-card");
    const drawn = GALLERY_CARD_KINDS.filter((kind) => designFor("cricket").draws.includes(kind));
    expect(drawn, "premise: cricket's design draws every card but the break card").toEqual([...cricketKinds]);
    for (const kind of drawn) {
      const sample = GALLERY_CARD_SAMPLES.find((s) => s.sportKey === "cricket" && s.kind === kind);
      expect(sample, `a card sample for cricket's ${kind}`).toBeDefined();
      expect(cells.filter((c) => c.cardSampleId === sample!.id), kind).toHaveLength(1);
    }
    // Each sponsor style, in the title's full face.
    for (const look of SPONSOR_STYLES) {
      expect(cells.filter((c) => c.sponsorSlot === look && c.sponsorCard === GALLERY_SPONSOR_CARDS[0]!.id), look).toHaveLength(1);
    }
    // Each match-screen case: every scene × every state (the Starting soon, Reconnecting and Stream ended screens, each over
    // the warming, live and ended match), plus the carousel on the scenes that carry it.
    for (const scene of OVERLAY_SCENES) {
      for (const snapshot of GALLERY_SNAPSHOT_KINDS) {
        expect(cells.filter((c) => isPlain(c) && c.scene === scene.id && c.snapshot === snapshot), `${scene.id} × ${snapshot}`).toHaveLength(1);
      }
      expect(cells.filter((c) => c.carousel && c.scene === scene.id), `${scene.id} carousel`).toHaveLength(SPONSOR_CAROUSEL_SCENES.includes(scene.id) ? 1 : 0);
    }
  });

  it("a design that does not draw a card gets no cell for it (the empty case: draws nothing → no card cells)", () => {
    const silent = { ...designFor("cricket"), draws: [] };
    const cells = galleryMatrix(() => silent, ["cricket"], OVERLAY_SCENES, [], [], [], [], GALLERY_CARD_SAMPLES);
    expect(cells.filter((c) => c.cardSampleId !== null)).toEqual([]);
    expect(cells.length, "its plain cells are still drawn").toBeGreaterThan(0);
    // And a design that draws only the over card gets exactly that one.
    const overOnly = galleryMatrix(() => ({ ...silent, draws: ["over-card"] }), ["cricket"], OVERLAY_SCENES, [], [], [], [], GALLERY_CARD_SAMPLES);
    expect(overOnly.filter((c) => c.cardSampleId !== null).map((c) => c.cardSampleId)).toEqual(["cricket-over-card"]);
  });

  it("every card sample names a sport and a kind the gallery can produce, and ids are unique", () => {
    expect(GALLERY_CARD_SAMPLES.length, "anti-vacuity").toBeGreaterThan(0);
    expect(new Set(GALLERY_CARD_SAMPLES.map((s) => s.id)).size).toBe(GALLERY_CARD_SAMPLES.length);
    for (const s of GALLERY_CARD_SAMPLES) {
      expect(OVERLAY_SPORT_KEYS, s.id).toContain(s.sportKey);
      expect(GALLERY_CARD_KINDS, s.id).toContain(s.kind);
    }
  });
});

// Groups 1-2 G7 — the break axis, the states, the side variants and the sponsor-at-break cells. Every expected number is read from a
// DECLARATION: the designs' own `breakCards` / `outcomeMoments` / `draws`, the engine's `naturalBreaks`, `entrantModel`, `canEndLevel` and
// config shape — never from `galleryCells`' own output; each sweep prints what it checked and fails on 0.
describe("G7 — groups 1-2 gallery cells", () => {
  const cells = galleryCells(designFor, []);
  const moduleOf = (sport: string) => builtinModules.find((m) => m.key === sport)!;
  // Groups 1-2: the sports whose design draws a break card and that are not group 3's (carrom cards two breaks too: its own rows are `the break axis ... group 3` below).
  const group12 = builtinModules.map((m) => m.key).filter((key) => designFor(key).draws.includes("break-card") && !GROUP3_SPORTS.includes(key));

  it("the groups 1-2 sports are the sports whose design draws a break card and are not group 3's — the designs' own table keys, no other", () => {
    expect([...GROUP12_SPORTS].sort()).toEqual([...group12].sort());
    expect(group12.length, "anti-vacuity").toBe(7);
  });

  it("break axis: every carded break kind has a break card, an interval state and one sponsor cell per tier — count === the product", () => {
    let checked = 0;
    for (const sport of group12) {
      const def = designFor(sport);
      const declared = (moduleOf(sport).naturalBreaks?.kinds ?? []).map((k) => k.kind);
      for (const kind of def.breakCards) {
        expect(declared, `${sport}: the engine declares a ${kind} break`).toContain(kind);
        expect(cells.filter((c) => c.sportKey === sport && c.cardSampleId === breakCardSampleId(sport, kind)), `${sport} × ${kind} card`).toHaveLength(1);
        expect(cells.filter((c) => c.sportKey === sport && c.stateSampleId === `${sport}-interval-${kind}`), `${sport} × ${kind} interval`).toHaveLength(1);
        for (const tier of SPONSOR_TIERS) {
          expect(cells.filter((c) => c.sportKey === sport && c.sponsorTier === tier && c.sponsorBreakKind === kind), `${sport} × ${kind} × ${tier}`).toHaveLength(1);
        }
        checked++;
      }
      expect(cells.filter((c) => c.sportKey === sport && c.sponsorTier !== null), `${sport}: sponsor-at-break cells`).toHaveLength(def.breakCards.length * SPONSOR_TIERS.length);
    }
    console.log(`break kinds checked: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    // Group 3's carrom cards two kinds too (H9): the sponsor cells of every sport are the groups 1-2 kinds checked above plus group 3's own.
    const group3Kinds = GROUP3_SPORTS.reduce((n, sport) => n + designFor(sport).breakCards.length, 0);
    expect(group3Kinds, "premise: group 3 cards carrom's two break kinds and no other").toBe(2);
    expect(cells.filter((c) => c.sponsorTier !== null)).toHaveLength((checked + group3Kinds) * SPONSOR_TIERS.length);
    // A sport that is neither a groups 1-2 nor a group 3 sport (cricket) carries none of the new families (group 3's own are H12's, below).
    let none = 0;
    for (const c of cells.filter((x) => !group12.includes(x.sportKey) && !GROUP3_SPORTS.includes(x.sportKey))) {
      expect([c.stateSampleId, c.sideVariant, c.sponsorTier], c.key).toEqual([null, null, null]);
      none++;
    }
    expect(none, "anti-vacuity: cricket's cells were read").toBeGreaterThan(0);
    // Group 3's sponsor-at-break cells follow the break axis alone (H9): carrom cards two kinds, chess and generic none.
    for (const sport of GROUP3_SPORTS) {
      expect(cells.filter((c) => c.sportKey === sport && c.sponsorTier !== null), `${sport}: one sponsor cell per tier per carded kind`).toHaveLength(designFor(sport).breakCards.length * SPONSOR_TIERS.length);
    }
    expect(cells.filter((c) => c.sportKey === "carrom" && c.sponsorTier !== null).length, "anti-vacuity: carrom's break kinds drew sponsor cells").toBeGreaterThan(0);
  });

  it("state cells exist exactly where the engine and the design declare the state (shoot-out, MATCH WON, suspension, level-play, draw)", () => {
    const stateKindsOf = (sport: string) => cells.filter((c) => c.sportKey === sport && c.stateSampleId !== null).map((c) => GALLERY_STATE_SAMPLES.find((s) => s.id === c.stateSampleId)!.kind);
    let checked = 0;
    for (const sport of group12) {
      const mod = moduleOf(sport);
      const def = designFor(sport);
      const cfg = mod.configSchema.parse({});
      const kinds = stateKindsOf(sport);
      const hasShootout = (mod.naturalBreaks?.kinds ?? []).some((k) => k.kind === "shootout_break");
      for (const k of ["shootout-running", "shootout-sudden-death", "shootout-decided"] as const) expect(kinds.includes(k), `${sport}: ${k}`).toBe(hasShootout && def.breakCards.includes("shootout_break"));
      expect(kinds.includes("match-won-shootout"), `${sport}: match-won-shootout`).toBe(hasShootout && def.outcomeMoments.includes("matchWon"));
      expect(kinds.includes("match-won") && kinds.includes("match-won-away"), `${sport}: MATCH WON both sides`).toBe(def.outcomeMoments.includes("matchWon"));
      // The engine's config says who can have a running suspension / a level tie-break / deuce.
      expect(kinds.filter((k) => k === "suspension" || k === "power-play").length > 0, `${sport}: suspension or power play`).toBe("suspensions" in (cfg as object));
      expect(kinds.includes("deuce") && kinds.includes("advantage") && kinds.includes("tiebreak"), `${sport}: tennis's level states`).toBe("game" in (cfg as object));
      // Draw: a league match that can end level (`canEndLevel`) and is of the clock-and-goal design.
      const canDraw = Object.hasOwn(CLOCK_GOAL_BREAK_CARDS, sport) && (mod.canEndLevel as (c: unknown) => boolean)(cfg);
      expect(kinds.includes("draw"), `${sport}: draw`).toBe(canDraw);
      // Credited after play: every sport.
      expect(kinds.includes("credited"), `${sport}: credited`).toBe(true);
      checked++;
    }
    console.log(`state sports checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(group12.length);
    // Every state kind is drawn by some sample: a kind nothing declares would be dead vocabulary.
    for (const kind of GALLERY_STATE_KINDS) expect(GALLERY_STATE_SAMPLES.some((s) => s.kind === kind), kind).toBe(true);
  });

  it("designDrawsState: a design that stops carding a kind loses that state's cell, never keeps a blank one (and the empty set draws nothing)", () => {
    const base = { id: "default" as const, draws: [] as never[], breakCards: [] as string[], outcomeMoments: [] as never[] };
    let checked = 0;
    for (const sample of GALLERY_STATE_SAMPLES) {
      if (sample.kind === "interval" || sample.kind === "match-won" || sample.kind === "match-won-away" || sample.kind === "match-won-shootout" || sample.kind.startsWith("shootout")) {
        expect(designDrawsState(base, sample), `${sample.id}: an empty design draws nothing`).toBe(false);
        checked++;
      }
    }
    const def = designFor("football");
    const interval = GALLERY_STATE_SAMPLES.find((s) => s.sportKey === "football" && s.kind === "interval")!;
    expect(designDrawsState(def, interval), "positive pair").toBe(true);
    expect(designDrawsState({ ...def, breakCards: def.breakCards.filter((k) => k !== interval.breakKind) }, interval), "the kind dropped").toBe(false);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });

  it("side variants: names the engine can carry — individual and pair sports from the engine's entrant kinds, the long and code labels for every sport", () => {
    const sportsOf = (id: string) => cells.filter((c) => c.sideVariant === id).map((c) => c.sportKey).sort();
    // H12: group 3's sports join the lists on the same rule - the engine's entrant kinds - so each list is read over groups 1-2 AND group 3.
    const group3 = builtinModules.map((m) => m.key).filter((key) => [OTHER_CHESS, OTHER_CARROM, OTHER_GENERIC].includes(designFor(key)));
    const sided = [...group12, ...group3];
    const individualAll = sided.filter((s) => engineEntrantKinds(s).includes("individual")).sort();
    const pairAll = sided.filter((s) => engineEntrantKinds(s).includes("pair")).sort();
    expect(sportsOf("masked-youth"), "individuals").toEqual(individualAll);
    expect(sportsOf("label-pair"), "pairs").toEqual(pairAll);
    for (const id of ["long-names", "label-8cp", "label-code"]) expect(sportsOf(id), id).toEqual([...sided].sort());
    expect(individualAll.length + pairAll.length, "anti-vacuity").toBeGreaterThan(0);
    expect(individualAll.filter((s) => group3.includes(s)).length, "anti-vacuity: group 3 has individual sports").toBeGreaterThan(0);
    // The variants' own contents: the label rule (R51) — the name up to 8 code points, a code for a longer one, a person's masked "NAME I.", a pair's "A/B".
    const cut = (s: string) => Array.from(s).length;
    const byId = (id: string) => GALLERY_SIDE_VARIANTS.find((v) => v.id === id)!;
    for (const side of byId("long-names").sides) {
      expect(cut(side.name), `${side.name}: longer than a box holds`).toBeGreaterThan(BOX_NAME_MAX_CHARS * 3);
      expect(side.short, "no explicit short: the name is cut by the box itself").toBeUndefined();
    }
    for (const side of byId("label-8cp").sides) {
      expect(cut(side.name), side.name).toBe(BOX_NAME_MAX_CHARS);
      expect(side.short, side.name).toBe(side.name.toUpperCase());
    }
    for (const side of byId("label-code").sides) {
      expect(cut(side.name), side.name).toBeGreaterThan(BOX_NAME_MAX_CHARS);
      expect(cut(side.short!), `${side.name}: a three-letter code`).toBe(3);
    }
    for (const side of byId("masked-youth").sides) {
      expect([side.kind, side.masked], side.name).toEqual(["person", true]);
      expect(side.short, side.name).toMatch(/^[A-ZÀ-Ý]+ [A-Z]\.$/);
    }
    for (const side of byId("label-pair").sides) {
      expect(side.kind, side.name).toBe("pair");
      expect(side.short, side.name).toMatch(/^[A-Z]\/[A-Z]$/);
    }
  });

  it("a design that stops carding a break kind loses that kind's card, interval and sponsor cells, and keeps the others'", () => {
    const real = designFor("football");
    expect(real.breakCards.length, "premise: football cards more than one kind").toBeGreaterThan(1);
    const dropped = real.breakCards[0]!;
    const lessFor = (sport: string) => (sport === "football" ? { ...real, breakCards: real.breakCards.filter((k) => k !== dropped) } : designFor(sport));
    const cut = galleryMatrix(lessFor, ["football"], OVERLAY_SCENES, [], [], [], [], GALLERY_CARD_SAMPLES, GALLERY_STATE_SAMPLES, [], SPONSOR_TIERS);
    expect(cut.filter((c) => c.cardSampleId === breakCardSampleId("football", dropped)), "its card").toEqual([]);
    expect(cut.filter((c) => c.stateSampleId === `football-interval-${dropped}`), "its interval").toEqual([]);
    expect(cut.filter((c) => c.sponsorBreakKind === dropped), "its sponsor cells").toEqual([]);
    for (const kept of real.breakCards.filter((k) => k !== dropped)) {
      expect(cut.filter((c) => c.cardSampleId === breakCardSampleId("football", kept)), `${kept} card`).toHaveLength(1);
      expect(cut.filter((c) => c.sponsorBreakKind === kept), `${kept} sponsors`).toHaveLength(SPONSOR_TIERS.length);
    }
  });

  it("the empty case: no state samples, side variants or sponsor tiers → none of the new cells", () => {
    const none = galleryMatrix(designFor, OVERLAY_SPORT_KEYS, OVERLAY_SCENES, [], [], [], [], [], [], [], []);
    expect(none.filter((c) => c.stateSampleId !== null || c.sideVariant !== null || c.sponsorTier !== null)).toEqual([]);
    expect(none.length, "premise: the plain family is still there").toBeGreaterThan(0);
  });

  it("gallerySponsorPlan with a tier and a break: the planner's airing carries the tier's look and the break's kind; a tier in another look is refused", () => {
    let checked = 0;
    for (const tier of SPONSOR_TIERS) {
      const style = SPONSOR_STYLE_BY_TIER[tier];
      const plan = gallerySponsorPlan(style, undefined, undefined, { tier, breakKind: "half_time" });
      expect(plan!.airings, tier).toHaveLength(1);
      expect(plan!.airings[0]!.style, tier).toBe(style);
      expect(plan!.airings[0]!.breakKind, tier).toBe("half_time");
      expect(plan!.cards[0]!.tier, tier).toBe(tier);
      checked++;
      const other = SPONSOR_TIERS.find((t) => SPONSOR_STYLE_BY_TIER[t] !== style)!;
      expect(() => gallerySponsorPlan(style, undefined, undefined, { tier: other }), `${tier} vs ${other}`).toThrow(/no tier airs in/);
    }
    expect(checked, "anti-vacuity").toBe(SPONSOR_TIERS.length);
  });
});

// Per-sport overlay group 3 H12 - the cells of chess (`boardgame`), carrom and generic on the "other" design. Every expected number is read from a DECLARATION (the
// registry's design per sport, the design's `outcomeMoments` / `draws`, the engine's own method lists, event schemas, variants and entrant kinds), never from `galleryCells`'
// own output; each sweep prints what it checked and fails on 0.
describe("H12 - group 3 gallery cells", () => {
  const cells = galleryCells(designFor, []);
  const OTHER_DESIGNS = [OTHER_CHESS, OTHER_CARROM, OTHER_GENERIC];
  const group3 = builtinModules.map((m) => m.key).filter((key) => OTHER_DESIGNS.includes(designFor(key)));
  const moduleOf = (sport: string) => builtinModules.find((m) => m.key === sport)!;
  const kindsOf = (sport: string): string[] => cells.filter((c) => c.sportKey === sport && c.stateSampleId !== null).map((c) => GALLERY_STATE_SAMPLES.find((s) => s.id === c.stateSampleId)!.kind);

  it("the group 3 sports are the sports the registry maps to the other design - the matrix's own list, no other", () => {
    expect([...GROUP3_SPORTS].sort()).toEqual([...group3].sort());
    expect(group3.length, "anti-vacuity").toBe(3);
  });

  it("state cells exist exactly where the design and the engine declare the state, counted: MATCH WON where the design stages it, a draw and a credited result everywhere, the method families, tie-break, the Black-home pairing, the tally and the win-loss states from the engine's own lists", () => {
    let checked = 0;
    for (const sport of group3) {
      const def = designFor(sport);
      const mod = moduleOf(sport);
      const kinds = kindsOf(sport);
      expect(kinds.includes("match-won") && kinds.includes("match-won-away"), `${sport}: MATCH WON both sides iff the design stages it`).toBe(def.outcomeMoments.includes("matchWon"));
      expect(kinds.includes("match-won") || kinds.includes("match-won-away"), `${sport}: MATCH WON is both sides or neither`).toBe(def.outcomeMoments.includes("matchWon"));
      expect(kinds.includes("draw"), `${sport}: a level result`).toBe(true);
      expect(kinds.includes("credited"), `${sport}: a walkover after play`).toBe(true);
      const schemas = (mod.eventSchemas ?? {}) as Record<string, unknown>;
      // Chess: the pairing's colour, the method families and the tie-break are the module's own declarations.
      expect(kinds.includes("black-home"), `${sport}: Black home`).toBe(Object.hasOwn(schemas, "boardgame.pairing"));
      expect(kinds.includes("method-decisive"), `${sport}: a decisive method`).toBe(sport === "boardgame" && DECISIVE_METHODS.length > 0);
      // A win with no method recorded exists iff the engine's own result schema lets the method be absent.
      expect(kinds.includes("method-none"), `${sport}: a win with no method`).toBe(sport === "boardgame" && BoardgameResult.shape.method.isOptional());
      // Carrom's extra board exists iff the module's own default cfg carries the tie-board rule (`tieBoard`, "extra" by default).
      const defaultCfg = (() => {
        try {
          return mod.configSchema.parse({}) as Record<string, unknown>;
        } catch {
          return {};
        }
      })();
      expect(kinds.includes("extra-board"), `${sport}: the extra board`).toBe(defaultCfg.tieBoard === "extra");
      expect(kinds.includes("method-drawn"), `${sport}: a drawn method`).toBe(sport === "boardgame" && DRAWN_METHODS.length > 0);
      expect(kinds.includes("tiebreak-pending") && kinds.includes("tiebreak-decided"), `${sport}: the tie-break pair`).toBe(Object.hasOwn(schemas, "boardgame.tiebreak"));
      // Generic: a tally exists iff the module records a press, the win-loss pair iff it has a win-loss variant.
      expect(kinds.includes("tally"), `${sport}: the tally`).toBe(Object.hasOwn(schemas, "generic.score"));
      expect(kinds.includes("win-loss") && kinds.includes("win-loss-decided"), `${sport}: win-loss`).toBe(Object.hasOwn(mod.variants as object, "win_loss"));
      checked++;
    }
    console.log(`group 3 state sports checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(group3.length);
    // the states of a sport the declaration says it cannot be in are absent: no tie-break for carrom, no tally for chess
    expect(kindsOf("carrom").filter((k) => ["black-home", "tally", "tiebreak-pending", "win-loss"].includes(k)), "carrom has none of the others' states").toEqual([]);
    expect(kindsOf("generic").filter((k) => ["black-home", "method-decisive", "tiebreak-pending"].includes(k)), "generic has none of chess's states").toEqual([]);
  });

  it("the cell count of every group 3 family is the product of its declarations: states + side variants + the toss card, per sport", () => {
    let expected = 0;
    for (const sport of group3) {
      const def = designFor(sport);
      for (const sample of GALLERY_STATE_SAMPLES) if (sample.sportKey === sport && designDrawsState(def, sample)) expected++;
      for (const v of GALLERY_SIDE_VARIANTS) if (v.sports.includes(sport)) expected++;
      for (const c of GALLERY_CARD_SAMPLES) if (c.sportKey === sport && def.draws.includes(c.kind) && (c.breakKind === undefined || def.breakCards.includes(c.breakKind))) expected++;
    }
    const actual = cells.filter((c) => group3.includes(c.sportKey) && (c.stateSampleId !== null || c.sideVariant !== null || c.cardSampleId !== null)).length;
    console.log(`group 3 cells beyond the plain family: ${actual}, expected from the declarations: ${expected}`);
    expect(expected, "anti-vacuity").toBeGreaterThan(0);
    expect(actual).toBe(expected);
    // each sport owns at least one state cell and one side-variant cell
    for (const sport of group3) {
      expect(kindsOf(sport).length, `${sport}: states`).toBeGreaterThan(0);
      expect(cells.filter((c) => c.sportKey === sport && c.sideVariant !== null).length, `${sport}: side variants`).toBeGreaterThan(0);
    }
  });

  it("the toss card: carrom's gallery cell exists iff its design draws the toss and the engine declares one; no other group 3 sport has one", () => {
    let checked = 0;
    for (const sport of group3) {
      const drawn = designFor(sport).draws.includes("toss");
      expect(drawn, `${sport}: the design draws a toss iff the engine declares one`).toBe(declaresToss(sport));
      expect(cells.filter((c) => c.sportKey === sport && c.cardSampleId === `${sport}-toss`), `${sport}: toss cell`).toHaveLength(drawn ? 1 : 0);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(group3.length);
    expect(cells.filter((c) => c.cardSampleId === "carrom-toss"), "carrom's toss, once").toHaveLength(1);
    expect(GALLERY_CARD_SAMPLES.find((c) => c.id === "carrom-toss")).toMatchObject({ sportKey: "carrom", kind: "toss", state: "toss" });
  });

  it("the break axis: the design is the one authority - every sport's table matches what its design cards (a carrom break card declared in the design without its gallery table reds here)", () => {
    let checked = 0;
    let kinds = 0;
    for (const sport of builtinModules.map((m) => m.key)) {
      const def = designFor(sport);
      expect([...(BREAK_KINDS_BY_SPORT[sport] ?? [])].sort(), `${sport}: the gallery's table vs the design's breakCards`).toEqual([...def.breakCards].sort());
      kinds += def.breakCards.length;
      checked++;
    }
    expect(checked, "every sport").toBe(builtinModules.length);
    expect(kinds, "anti-vacuity: groups 1-2 card break kinds").toBeGreaterThan(0);
  });

  it("break kinds on a group 3 design: a card, an interval and a sponsor cell per tier for EACH kind the design cards - count === the product, keys unique (the break-kind axis)", () => {
    const real = designFor("carrom");
    const kinds = real.breakCards;
    expect(kinds.length, "premise: the real carrom design cards the engine's two breaks (H9)").toBe(2);
    const made = galleryMatrix(designFor, ["carrom"], OVERLAY_SCENES, [], [], [], [], GALLERY_CARD_SAMPLES, GALLERY_STATE_SAMPLES, [], SPONSOR_TIERS);
    for (const kind of kinds) {
      expect(made.filter((c) => c.cardSampleId === breakCardSampleId("carrom", kind)), `${kind}: card`).toHaveLength(1);
      expect(made.filter((c) => c.stateSampleId === intervalSampleId("carrom", kind)), `${kind}: interval`).toHaveLength(1);
      expect(made.filter((c) => c.sponsorBreakKind === kind), `${kind}: one sponsor cell per tier`).toHaveLength(SPONSOR_TIERS.length);
    }
    expect(made.filter((c) => c.sponsorTier !== null), "the product").toHaveLength(kinds.length * SPONSOR_TIERS.length);
    expect(new Set(made.map((c) => c.key)).size, "keys unique").toBe(made.length);
    // The positive pair, the design that stops carding a kind: its three cells go and the other kind's stay.
    const [dropped, kept] = kinds as [string, string];
    const less = galleryMatrix((s) => (s === "carrom" ? { ...real, breakCards: [kept] } : designFor(s)), ["carrom"], OVERLAY_SCENES, [], [], [], [], GALLERY_CARD_SAMPLES, GALLERY_STATE_SAMPLES, [], SPONSOR_TIERS);
    expect(less.filter((c) => c.cardSampleId === breakCardSampleId("carrom", dropped) || c.stateSampleId === intervalSampleId("carrom", dropped) || c.sponsorBreakKind === dropped), `${dropped} dropped: none of its cells`).toEqual([]);
    expect(less.filter((c) => c.cardSampleId === breakCardSampleId("carrom", kept)), `${kept} kept: its card`).toHaveLength(1);
    // Chess and generic declare no natural break: no card, interval or sponsor-at-break cell.
    const none = galleryMatrix(designFor, ["boardgame", "generic"], OVERLAY_SCENES, [], [], [], [], GALLERY_CARD_SAMPLES, GALLERY_STATE_SAMPLES, [], SPONSOR_TIERS);
    expect(none.filter((c) => c.sponsorBreakKind !== null || (c.cardSampleId ?? "").includes("-break-card-") || (c.stateSampleId ?? "").includes("-interval-")), "chess and generic card no break").toEqual([]);
  });

  it("the empty case: no group 3 sports -> none of group 3's families", () => {
    const made = galleryMatrix(designFor, [], OVERLAY_SCENES, [], [], [], [], GALLERY_CARD_SAMPLES, GALLERY_STATE_SAMPLES, GALLERY_SIDE_VARIANTS, SPONSOR_TIERS);
    expect(made).toEqual([]);
  });
});
