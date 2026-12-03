// The staff overlay gallery's cells and moment samples (R2007; spec 2026-10-15 §4.8). PURE: no server import, no
// React — the gallery page builds the cell list on the server and the e2e renders it 1:1, so this file is the gallery's
// ONE cell source (review I3) and every sweep over the gallery is a sweep over these cells.
//
// A cell is one (sport's design × scene × snapshot kind), plus one per moment sample in each scene whose moments fire,
// plus one per Result-card variant, plus (R4 S7) one per sponsor slot the sport's design declares, and one per carousel
// scene for each carousel sport. The design comes from the lookup passed IN (per-sport overlay T1; the page passes
// `designFor`), never from the design table directly: `design-extensibility.test.ts` hands it a probe design and
// expects that design's cells. Type-only, so this file stays free of React.
import type { RecentEvent } from "@/lib/overlay-recent-types";
import { SPONSOR_STYLE_BY_TIER, planSponsors, type SponsorCard, type SponsorPlan, type SponsorStyle } from "@/lib/sponsor-plan";
import { SPONSOR_STYLES } from "@/lib/sponsor-styles";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { OVERLAY_SPORT_KEYS } from "./overlay-tokens";
import { OVERLAY_SCENES, SPONSOR_CAROUSEL_SCENES, type OverlaySceneDef, type SceneId } from "./overlay-scenes";
import type { OnAirItem, SportDesign } from "./designs/types";

/** What a cell needs of a sport's design: its id and the kinds it draws. The id is any string here, so the
 *  extensibility test's probe design (a sport's NEXT design) runs through the same cell source. The sponsor looks are
 *  NOT part of it (per-sport overlay T8): every design declares a slot per look (`SportDesign.sponsorSlots` is a
 *  `Record<SponsorStyle, …>`), and a tier airs in any of them, so the cells follow `SPONSOR_STYLES`, the one list. */
export type GalleryDesign = { id: string; draws: SportDesign["draws"] };

/** Per-sport overlay T8: the break and opener cards a design can draw — the `OnAirItem` kinds that are neither a slab nor a
 *  sponsor. A card cell draws one of them through the REAL producer (`endOfOverMoment`, `batterCardMoment`,
 *  `inningsCardMoment`, `tossMoment`, and since groups 1-2 G4b `breakCardMoment`), over the snapshot state that producer reads. */
export const GALLERY_CARD_KINDS = ["over-card", "batter-card", "innings-card", "toss", "break-card"] as const satisfies readonly OnAirItem["kind"][];
export type GalleryCardKind = (typeof GALLERY_CARD_KINDS)[number];

/** The match state a card's producer reads: `live` is the sport's live sample; `toss` is the match with its toss recorded
 *  and no ball bowled; `innings-break` is the interval between innings; `break` is the match at its FIRST break its design
 *  cards (half-time, the end of a quarter or a period) — `gallery-snapshots.ts` `galleryCardSnapshots`. */
export type GalleryCardState = "live" | "toss" | "innings-break" | "break";

export interface CardSample {
  id: string;
  sportKey: string;
  kind: GalleryCardKind;
  state: GalleryCardState;
}

/** Cricket's four cards and the groups 1-2 sports' break card, one sample each. A cell exists only where the sport's design DRAWS the kind (`SportDesign.draws`),
 *  so a sport's next design that leaves one out gets no cell for it, never a blank one. */
export const GALLERY_CARD_SAMPLES: readonly CardSample[] = [
  { id: "cricket-over-card", sportKey: "cricket", kind: "over-card", state: "live" },
  { id: "cricket-batter-card", sportKey: "cricket", kind: "batter-card", state: "live" },
  { id: "cricket-innings-card", sportKey: "cricket", kind: "innings-card", state: "innings-break" },
  { id: "cricket-toss", sportKey: "cricket", kind: "toss", state: "toss" },
  // Groups 1-2 G4b: the break card of the clock-and-goal design's three sports, one sample each, at the sport's first carded break.
  // G7 owes the rest of the matrix for them (every carded kind, every locale, long names, the shoot-out break).
  { id: "football-break-card", sportKey: "football", kind: "break-card", state: "break" },
  { id: "hockey-break-card", sportKey: "hockey", kind: "break-card", state: "break" },
  { id: "icehockey-break-card", sportKey: "icehockey", kind: "break-card", state: "break" },
  // Groups 1-2 G5b: the set design's four sports, the same way (the first carded break of the seeded walk). G7 owes the rest of the matrix for
  // them (every carded kind, every locale, long names, a best-of-five card at its fullest).
  { id: "tennis-break-card", sportKey: "tennis", kind: "break-card", state: "break" },
  { id: "badminton-break-card", sportKey: "badminton", kind: "break-card", state: "break" },
  { id: "tabletennis-break-card", sportKey: "tabletennis", kind: "break-card", state: "break" },
  { id: "volleyball-break-card", sportKey: "volleyball", kind: "break-card", state: "break" },
];

export type GallerySnapshotKind = "warming" | "live" | "ended";
export const GALLERY_SNAPSHOT_KINDS: readonly GallerySnapshotKind[] = ["warming", "live", "ended"];

/** The states the Overlay preview card draws (WBR I2): the gallery's three plus an ABANDONED fixture and (groups 1-2 G4b) the match at
 *  its first carded BREAK — the picture the Break chip's break card is drawn over; for a sport whose design cards no break it is the live state, unused. The gallery's own cells stay
 *  on `GallerySnapshotKind` — a phone or a browser source reaches `final` only for a match that is decided or abandoned, so the
 *  card's Stream ended chip needs the second of those, and no gallery cell does. */
export type PreviewStateKind = GallerySnapshotKind | "abandoned" | "break";
export const PREVIEW_STATE_KINDS: readonly PreviewStateKind[] = [...GALLERY_SNAPSHOT_KINDS, "abandoned", "break"];

export interface MomentSample {
  id: string;
  sportKey: string;
  /** The `MOMENT_RULES` key this sample exercises — an engine event type, `derived.setWon` or `derived.pointState`. */
  ruleKey: string;
  event: RecentEvent;
}

const AT = "2026-10-15T19:30:00.000Z";
/** A sample event: `seq` 41 throughout (any value above the slab's baseline of `seq − 1`), at a fixed instant. */
const ev = (type: string, payload: RecentEvent["payload"], derived?: RecentEvent["derived"]): RecentEvent => ({
  seq: 41,
  type,
  at: AT,
  payload,
  ...(derived ? { derived } : {}),
});
const person = (name: string) => ({ name, masked: false });

/**
 * Decision 7: at least one sample per `(sport, rule key)` in `MOMENT_RULES`, and three for cricket's `cricket.ball`
 * (six, four, wicket — spec §4.8 names all three): 19 at pin, and groups 1-2 G3 added one for each of its six new rules (the
 * football penalty and shoot-out kick, the hockey and ice hockey shoot-out attempt and set piece) — 25. Each is a `RecentEvent` carrying exactly the fields its
 * rule reads (`server/overlay/recent.ts` is the shape's producer); the gallery derives the slab from it through the real
 * `momentsFor`, never a typed headline. `gallery-matrix.test.ts` holds the coverage exact and proves each one fires
 * through its own rule.
 */
export const GALLERY_MOMENT_SAMPLES: readonly MomentSample[] = [
  {
    id: "cricket-six",
    sportKey: "cricket",
    ruleKey: "cricket.ball",
    event: ev("cricket.ball", { person: person("Rashida Okonkwo"), runs: 6, boundary: 6 }),
  },
  {
    id: "cricket-four",
    sportKey: "cricket",
    ruleKey: "cricket.ball",
    event: ev("cricket.ball", { person: person("Tomasz Wiśniewski"), runs: 4, boundary: 4 }),
  },
  {
    id: "cricket-wicket",
    sportKey: "cricket",
    ruleKey: "cricket.ball",
    event: ev("cricket.ball", { person: person("Rashida Okonkwo"), runs: 0, wicketKind: "caught" }, { batter: { runs: 47, balls: 31 } }),
  },
  {
    id: "cricket-superover-six",
    sportKey: "cricket",
    ruleKey: "cricket.superover.ball",
    event: ev("cricket.superover.ball", { person: person("Tomasz Wiśniewski"), runs: 6, boundary: 6 }),
  },
  {
    id: "football-goal",
    sportKey: "football",
    ruleKey: "football.goal",
    event: ev("football.goal", { side: 0, person: person("Ada Okafor"), penalty: true }),
  },
  {
    id: "football-card",
    sportKey: "football",
    ruleKey: "football.card",
    event: ev("football.card", { side: 1, person: person("Callum MacLeod-Brennan"), colour: "yellow" }),
  },
  {
    id: "football-penalty",
    sportKey: "football",
    ruleKey: "football.penalty",
    event: ev("football.penalty", { side: 1, person: person("Callum MacLeod-Brennan"), outcome: "saved" }),
  },
  {
    id: "football-shootout-kick",
    sportKey: "football",
    ruleKey: "football.shootout.kick",
    event: ev("football.shootout.kick", { side: 0, person: person("Ada Okafor"), scored: true }),
  },
  {
    id: "hockey-goal",
    sportKey: "hockey",
    ruleKey: "hockey.goal",
    event: ev("hockey.goal", { side: 0, person: person("Ines van der Berg"), kind: "pc" }),
  },
  {
    id: "hockey-card",
    sportKey: "hockey",
    ruleKey: "hockey.suspension.start",
    event: ev("hockey.suspension.start", { side: 1, person: person("Priya Raghunathan"), class: "green" }),
  },
  {
    id: "hockey-shootout-attempt",
    sportKey: "hockey",
    ruleKey: "hockey.shootout.attempt",
    event: ev("hockey.shootout.attempt", { side: 1, person: person("Priya Raghunathan"), scored: false }),
  },
  {
    id: "hockey-set-piece",
    sportKey: "hockey",
    ruleKey: "hockey.set_piece",
    event: ev("hockey.set_piece", { side: 0, person: person("Ines van der Berg"), setPiece: "stroke", outcome: "scored" }),
  },
  {
    id: "icehockey-goal",
    sportKey: "icehockey",
    ruleKey: "icehockey.goal",
    event: ev("icehockey.goal", { side: 0, person: person("Mikko Lehtonen"), kind: "pp" }),
  },
  {
    id: "icehockey-penalty",
    sportKey: "icehockey",
    ruleKey: "icehockey.suspension.start",
    event: ev("icehockey.suspension.start", { side: 1, person: person("Jean-Sébastien Tremblay"), class: "minor" }),
  },
  {
    id: "icehockey-shootout-attempt",
    sportKey: "icehockey",
    ruleKey: "icehockey.shootout.attempt",
    event: ev("icehockey.shootout.attempt", { side: 0, person: person("Mikko Lehtonen"), scored: true }),
  },
  {
    id: "icehockey-set-piece",
    sportKey: "icehockey",
    ruleKey: "icehockey.set_piece",
    event: ev("icehockey.set_piece", { side: 1, person: person("Jean-Sébastien Tremblay"), setPiece: "ps", outcome: "missed" }),
  },
  {
    id: "tennis-ace",
    sportKey: "tennis",
    ruleKey: "tennis.point",
    event: ev("tennis.point", { side: 0, person: person("Elena Kovačević"), kind: "ace" }),
  },
  {
    id: "tennis-set",
    sportKey: "tennis",
    ruleKey: "derived.setWon",
    event: ev("tennis.point", { side: 0 }, { setWon: { set: 1, winner: 0, home: 6, away: 4 } }),
  },
  {
    id: "tennis-match-point",
    sportKey: "tennis",
    ruleKey: "derived.pointState",
    event: ev("tennis.point", { side: 0 }, { pointState: { kind: "match", side: 0, fresh: true } }),
  },
  {
    id: "badminton-game",
    sportKey: "badminton",
    ruleKey: "derived.setWon",
    event: ev("badminton.rally", { side: 0 }, { setWon: { set: 1, winner: 0, home: 21, away: 17 } }),
  },
  {
    id: "badminton-game-point",
    sportKey: "badminton",
    ruleKey: "derived.pointState",
    event: ev("badminton.rally", { side: 1 }, { pointState: { kind: "set", side: 1, fresh: true } }),
  },
  {
    id: "tabletennis-game",
    sportKey: "tabletennis",
    ruleKey: "derived.setWon",
    event: ev("tabletennis.rally", { side: 1 }, { setWon: { set: 2, winner: 1, home: 9, away: 11 } }),
  },
  {
    id: "tabletennis-match-point",
    sportKey: "tabletennis",
    ruleKey: "derived.pointState",
    event: ev("tabletennis.rally", { side: 0 }, { pointState: { kind: "match", side: 0, fresh: true } }),
  },
  {
    id: "volleyball-set",
    sportKey: "volleyball",
    ruleKey: "derived.setWon",
    event: ev("volleyball.rally", { side: 0 }, { setWon: { set: 3, winner: 0, home: 25, away: 23 } }),
  },
  {
    id: "volleyball-set-point",
    sportKey: "volleyball",
    ruleKey: "derived.pointState",
    event: ev("volleyball.rally", { side: 1 }, { pointState: { kind: "set", side: 1, fresh: true } }),
  },
];

/** A Result-card variant other than "decided by play" (void, walkover, abandoned, …; review m11). */
export interface ResultVariant {
  status: string;
  sportKey: string;
}

/** The two sports result variants are drawn for: cricket (the longest card text) and badminton. Chosen when they were
 *  the two templates' defaults; since per-sport overlay T1 every sport is on its own design, and cricket is the sport
 *  T6 gives a design of its own, so the pair still covers both designs to come. */
export const GALLERY_RESULT_VARIANT_SPORTS = ["cricket", "badminton"] as const;

/** R4 S7: the two sports carousel cells are drawn for — the result variants' pair. The card
 *  layout is sport-agnostic apart from the palette, which the sponsor slot cells already sweep across every sport. */
export const GALLERY_CAROUSEL_SPORTS = GALLERY_RESULT_VARIANT_SPORTS;

export interface GalleryCell {
  key: string;
  designId: string;
  sportKey: string;
  scene: SceneId;
  snapshot: GallerySnapshotKind;
  momentSampleId: string | null;
  resultStatus: string | null;
  /** R4 S7: a sponsor card pinned in this slot (scene "live", snapshot "live"); null otherwise. */
  sponsorSlot: SponsorStyle | null;
  /** R4 S7: WHICH gallery card a sponsor cell pins (`GALLERY_SPONSOR_CARDS`); null on every other cell. */
  sponsorCard: string | null;
  /** R4 S7: the scene carousel's cell (a carousel scene, its cards and no airing). */
  carousel: boolean;
  /** T8: a break or opener card pinned over the live scene (`GALLERY_CARD_SAMPLES` by id); null otherwise. */
  cardSampleId: string | null;
  /** T8: the title sponsor's "presented by" lockup on its own (scene "live", snapshot "live", a plan with no airing). */
  lockup: boolean;
}

/** Fix round 2: the gallery card whose name is too long for any slot — the ellipsis's and the clamp's witness. */
export const GALLERY_SPONSOR_WITNESS_ID = "gallery-card-witness";

/** R4 S7: the gallery's sponsor cards. The title carries the brief's realistic 43-character name, a logo and a short code
 *  — every part of the card's face at its longest; the gold has neither logo nor code (the monogram, no link). */
export const GALLERY_SPONSOR_CARDS: readonly SponsorCard[] = [
  {
    id: "gallery-card-title",
    sponsorId: "gallery-sponsor-title",
    name: "Northbridge Athletic Football & Social Club",
    logoUrl: `data:image/svg+xml,${encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='12' fill='#16365c'/><path d='M14 46 32 14l18 32z' fill='#f2b705'/></svg>",
    )}`,
    tier: "title",
    onStream: true,
    shortCode: "NB7K",
  },
  { id: "gallery-card-gold", sponsorId: "gallery-sponsor-gold", name: "Harbourside Building Supplies", logoUrl: null, tier: "gold", onStream: true },
  // Fix round 2: the CUT witness. The 43-character name fits whole on every slot (758 px of Barlow Condensed Bold at
  // 48 px in the lower third's 816 px text column; two lines in the banner's 480), so the ellipsis and the clamp need a
  // name that cannot fit: the longest an organiser can enter (`CreateSponsor.name`, 80 characters) — 1448 px, so one
  // line overflows the lower third and the banner wraps to four lines against its two. Every face part at its longest:
  // a logo and an 8-character code. `sponsor-card.test.tsx` derives both claims from the font and the declared slots.
  {
    id: GALLERY_SPONSOR_WITNESS_ID,
    sponsorId: "gallery-sponsor-witness",
    name: "The Northbridge and District Amateur Football, Cricket, Hockey and Bowling Trust",
    logoUrl: `data:image/svg+xml,${encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='12' fill='#1f4d2b'/><circle cx='32' cy='32' r='16' fill='#f2f2f2'/></svg>",
    )}`,
    tier: "silver",
    onStream: true,
    shortCode: "WTN8X3QR",
  },
];

/** Fix round 1 (m3) and round 2: the sports whose sponsor cells pin EVERY gallery card, not only the title — the gold
 *  card's plain face (no logo, so the monogram; no short code, so no link) and the witness's cut name — the result
 *  variants' pair. */
export const GALLERY_SPONSOR_FACE_SPORTS = GALLERY_RESULT_VARIANT_SPORTS;

/** The REAL planner's plan for a gallery sponsor cell: one minor break at the sample seq (41) aired by `cardId`
 *  (default: the title, the first gallery card), the only card ticked, in the slot's look. Since per-sport overlay T4 the
 *  look is the card's TIER (`SPONSOR_STYLE_BY_TIER`), so the cell's card carries the first tier that airs in `style` —
 *  its face (name, logo, link) is the gallery card's own — and the airing is exactly what a broadcast would draw there.
 *  `null` style: the carousel's plan — every card, no airing. Refuses by name when the planner plans otherwise.
 *  `cards` (per-sport overlay T7, m6-6): the cards the plan is made of and `cardId` is found among — the gallery's own by
 *  default, or the Overlay preview card's (a club's SAMPLE sponsors, an org's real ones). */
export function gallerySponsorPlan(
  style: SponsorStyle | null,
  cardId: string = GALLERY_SPONSOR_CARDS[0]!.id,
  cards: readonly SponsorCard[] = GALLERY_SPONSOR_CARDS,
): SponsorPlan {
  const tier = style === null ? undefined : SPONSOR_TIERS.find((t) => SPONSOR_STYLE_BY_TIER[t] === style);
  if (style !== null && tier === undefined) throw new Error(`overlay gallery: no tier airs in ${style}`);
  const face = cards.find((c) => c.id === cardId);
  if (face === undefined) throw new Error(`overlay gallery: no gallery card ${cardId}`);
  const plan = planSponsors({
    breaks: tier === undefined ? [] : [{ seq: 41, at: AT, kind: "over_end", size: "minor" }],
    windowSeqs: tier === undefined ? [] : [41],
    settings: { enabled: true, frequency: "busy" },
    cards: tier === undefined ? cards : [{ ...face, tier }],
    assignedCards: [],
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now: Date.parse(AT) + 1_000,
    complete: true,
  }).plan;
  if (plan === null || plan.airings.length !== (tier === undefined ? 0 : 1)) {
    throw new Error(`overlay gallery: the planner planned ${plan?.airings.length ?? "no plan"} airing(s) for ${String(style)}`);
  }
  if (tier !== undefined && (plan.airings[0]!.cardId !== cardId || plan.airings[0]!.style !== style)) {
    throw new Error(`overlay gallery: no gallery card ${cardId} aired in ${String(style)}`);
  }
  return plan;
}

/**
 * One design per sport (per-sport overlay T1): `designOf(sport)`.
 * Plain cells: sport × scene × snapshot kind.
 * Moment cells: the sample's sport × sample × every scene whose `momentsFire` is true (snapshot "live"; decision 8).
 * A scene with `momentsFire: false` gets none.
 * Variant cells: the variant's sport × variant (scene "live", snapshot "ended").
 * Sponsor cells (R4 S7, spec 2026-10-27 §3.5; T8): sport × EVERY sponsor look (`SPONSOR_STYLES`, the one list — banner,
 * lower third and the partner's chip; every design declares a slot per look) (scene "live", snapshot "live"), pinning the
 * title card's full face; for `faceSports`, one more cell per look per other gallery card: the gold's plain face (no
 * logo, no link; fix round 1, m3) and the witness's cut name (fix round 2).
 * Lockup cells (T8): sport × the title sponsor's lockup alone (scene "live", snapshot "live").
 * Card cells (T8): a card sample's sport × sample, for the cards that sport's design DRAWS (`draws`), scene "live".
 * Carousel cells (R4 S7): a carousel sport × each scene in `scenes` that carries the carousel
 * (`SPONSOR_CAROUSEL_SCENES`); Starting soon reads the warming snapshot, any other the live one.
 */
export function galleryMatrix(
  designOf: (sportKey: string) => GalleryDesign,
  sports: readonly string[],
  scenes: readonly OverlaySceneDef[],
  samples: readonly MomentSample[],
  variants: readonly ResultVariant[],
  carouselSports: readonly string[],
  faceSports: readonly string[] = [],
  cardSamples: readonly CardSample[] = [],
): GalleryCell[] {
  const cells: GalleryCell[] = [];
  // `scene.id` is a SceneId for every shipped scene; a test may pass its own scene list to prove the momentsFire rule,
  // and those cells are never rendered.
  const sceneId = (scene: OverlaySceneDef) => scene.id as SceneId;
  for (const sportKey of sports) {
    {
      const def = designOf(sportKey);
      for (const scene of scenes) {
        for (const snapshot of GALLERY_SNAPSHOT_KINDS) {
          cells.push({
            key: `${def.id}|${sportKey}|${scene.id}|${snapshot}`,
            designId: def.id,
            sportKey,
            scene: sceneId(scene),
            snapshot,
            momentSampleId: null,
            resultStatus: null,
            sponsorSlot: null,
            sponsorCard: null,
            carousel: false,
            cardSampleId: null,
            lockup: false,
          });
        }
      }
      cells.push({
        key: `${def.id}|${sportKey}|live|lockup`,
        designId: def.id,
        sportKey,
        scene: "live",
        snapshot: "live",
        momentSampleId: null,
        resultStatus: null,
        sponsorSlot: null,
        sponsorCard: null,
        carousel: false,
        cardSampleId: null,
        lockup: true,
      });
      for (const sample of cardSamples) {
        if (sample.sportKey !== sportKey || !def.draws.includes(sample.kind)) continue;
        cells.push({
          key: `${def.id}|${sportKey}|live|card|${sample.kind}`,
          designId: def.id,
          sportKey,
          scene: "live",
          snapshot: "live",
          momentSampleId: null,
          resultStatus: null,
          sponsorSlot: null,
          sponsorCard: null,
          carousel: false,
          cardSampleId: sample.id,
          lockup: false,
        });
      }
      for (const slot of SPONSOR_STYLES) {
        const faces = (faceSports as readonly string[]).includes(sportKey) ? GALLERY_SPONSOR_CARDS : [GALLERY_SPONSOR_CARDS[0]!];
        for (const [i, face] of faces.entries()) {
          cells.push({
            key: `${def.id}|${sportKey}|live|sponsor|${slot}${i === 0 ? "" : `|${face.tier}`}`,
            designId: def.id,
            sportKey,
            scene: "live",
            snapshot: "live",
            momentSampleId: null,
            resultStatus: null,
            sponsorSlot: slot,
            sponsorCard: face.id,
            carousel: false,
            cardSampleId: null,
            lockup: false,
          });
        }
      }
    }
  }
  for (const sample of samples) {
    {
      const def = designOf(sample.sportKey);
      for (const scene of scenes) {
        if (!scene.momentsFire) continue;
        cells.push({
          key: `${def.id}|${sample.sportKey}|${scene.id}|moment|${sample.id}`,
          designId: def.id,
          sportKey: sample.sportKey,
          scene: sceneId(scene),
          snapshot: "live",
          momentSampleId: sample.id,
          resultStatus: null,
          sponsorSlot: null,
          sponsorCard: null,
          carousel: false,
          cardSampleId: null,
          lockup: false,
        });
      }
    }
  }
  for (const variant of variants) {
    {
      const def = designOf(variant.sportKey);
      cells.push({
        key: `${def.id}|${variant.sportKey}|live|result|${variant.status}`,
        designId: def.id,
        sportKey: variant.sportKey,
        scene: "live",
        snapshot: "ended",
        momentSampleId: null,
        resultStatus: variant.status,
        sponsorSlot: null,
        sponsorCard: null,
        carousel: false,
        cardSampleId: null,
        lockup: false,
      });
    }
  }
  for (const sportKey of carouselSports) {
    {
      const def = designOf(sportKey);
      for (const scene of scenes) {
        if (!SPONSOR_CAROUSEL_SCENES.includes(sceneId(scene))) continue;
        cells.push({
          key: `${def.id}|${sportKey}|${scene.id}|carousel`,
          designId: def.id,
          sportKey,
          scene: sceneId(scene),
          snapshot: scene.id === "starting" ? "warming" : "live",
          momentSampleId: null,
          resultStatus: null,
          sponsorSlot: null,
          sponsorCard: null,
          carousel: true,
          cardSampleId: null,
          lockup: false,
        });
      }
    }
  }
  return cells;
}

/** The gallery's ONE cell source (review I3): `galleryMatrix` over the shipped sports, scenes and samples. The page
 *  calls it with `designFor`, and the extensibility test with a probe lookup. */
export function galleryCells(designOf: (sportKey: string) => GalleryDesign, variants: readonly ResultVariant[]): GalleryCell[] {
  return galleryMatrix(
    designOf,
    OVERLAY_SPORT_KEYS,
    OVERLAY_SCENES,
    GALLERY_MOMENT_SAMPLES,
    variants,
    GALLERY_CAROUSEL_SPORTS,
    GALLERY_SPONSOR_FACE_SPORTS,
    GALLERY_CARD_SAMPLES,
  );
}
