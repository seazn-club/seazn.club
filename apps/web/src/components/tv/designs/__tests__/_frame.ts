// Shared inputs for the TV design tests: INPUTS only. Every expected value in the tests that use these comes from the frame's
// own fields, the engine's declarations or the sport palette, never from the design's own output.
import { closedGames, scoreLevels } from "@/lib/score/levels";
import { TV_LABEL_KEYS, type TvFrame, type TvLabels, type TvStandings } from "../types";
import type { CourtMatch, Side, TvLevels } from "@/server/tv/court-view";

/** The labels that are TEMPLATES (the caller's words with a `{name}` the design fills): the sentinel carries the placeholder, so a
 *  design that forgets to fill it shows a literal `{n}` among the words, and one that fills it shows the value. */
const TEMPLATE_VARS = {
  historyGame: "n",
  upNextAt: "time",
  nextAt: "time",
  standingsPool: "key",
} as const satisfies Partial<Record<(typeof TV_LABEL_KEYS)[number], string>>;

/** Every label is a sentinel carrying its own key, so a hardcoded English word shows up as prose among sentinels. A template's
 *  sentinel carries its placeholder after the key (`⟦nextAt⟧ {time}`). */
export const keyLabels: TvLabels = Object.fromEntries(
  TV_LABEL_KEYS.map((k) => [k, k in TEMPLATE_VARS ? `⟦${k}⟧ {${TEMPLATE_VARS[k as keyof typeof TEMPLATE_VARS]}}` : `⟦${k}⟧`]),
) as TvLabels;

/** The match's levels as the court view builds them: the engine's `scoreLevels` and the completed games (`closedGames`) of the same
 *  summary. Null for a summary with no set table. */
export function levelsOf(summary: unknown): TvLevels | null {
  const levels = scoreLevels(summary);
  return levels === null ? null : { ...levels, closed: closedGames(summary) };
}

export const SIDES: [Side, Side] = [
  { name: "R. Kumar / S. Lee", colour: null },
  { name: "L. de Vries / J. Smit", colour: null },
];

/** A badminton summary as the engine publishes it (the shapes `lib/score/levels.ts` documents): game 1 closed 21-17, game 2 open 14-11. */
export const BADMINTON_SUMMARY = {
  headline: "1 — 0 · 14–11",
  perSide: [{ line: "1" }, { line: "0" }],
  detail: {
    sets: [
      { home: 21, away: 17, closed: true },
      { home: 14, away: 11, closed: false },
    ],
  },
};

/** A tennis summary: set 1 closed 6-4, set 2 open 5-4 in games, the game at 40-30. */
export const TENNIS_SUMMARY = {
  headline: "1 — 0 · 5–4 · 40–30",
  perSide: [{ line: "1" }, { line: "0" }],
  detail: {
    sets: [
      { home: 6, away: 4, closed: true },
      { home: 5, away: 4, closed: false },
    ],
    game: "40–30",
    gameKind: "standard",
  },
};

export function matchOf(over: Partial<CourtMatch> = {}): CourtMatch {
  return {
    fixtureId: "fx-1",
    divisionId: "dv-1",
    sides: SIDES,
    serving: null,
    levels: levelsOf(BADMINTON_SUMMARY),
    lines: ["1", "0"],
    status: "in_play",
    elapsed: 872,
    clock: null,
    ...over,
  };
}

export function frameOf(over: Partial<TvFrame> = {}): TvFrame {
  return {
    sportKey: "badminton",
    state: "live",
    courtName: "Court 3",
    match: matchOf(),
    reducedMotion: false,
    qr: { scoring: null },
    health: "live",
    labels: keyLabels,
    matchClock: null,
    nextAt: null,
    standings: null,
    ...over,
  };
}

/** A live match whose numerals are goals: no set table, the engine's own per-side headline lines. */
export const footballFrame = (over: Partial<TvFrame> = {}): TvFrame =>
  frameOf({ sportKey: "football", match: matchOf({ levels: null, lines: ["2", "1"], elapsed: 4032 }), ...over });

/** The scoring URL a real screen carries: `/score/dl_<43 base64url chars>` behind the public origin (`getScoringQrUrl`'s shape). */
export const SCORING_URL = `https://seazn.club/score/dl_${"aB3-_x9Zq".repeat(5).slice(0, 43)}`;

/** The visible words of a markup string: text nodes plus the accessible-name attributes (what a screen reader would say). */
export function wordsOf(markup: string): string[] {
  const text = markup.replace(/<[^>]*>/g, "\n").split("\n");
  const attrs = [...markup.matchAll(/\b(?:aria-label|alt|title)="([^"]*)"/g)].map((m) => m[1]!);
  return [...text, ...attrs].map((s) => s.replace(/&amp;/g, "&").trim()).filter((s) => s !== "");
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The element carrying `data-testid="<id>"`, as its outer HTML (balanced on its own tag), or null when none is drawn. The first
 *  match; React's static markup is well-formed, so counting same-named open and close tags finds the matching close. */
export function partOf(markup: string, testId: string): string | null {
  const open = new RegExp(`<([a-z0-9]+)\\b[^>]*\\bdata-testid="${escapeRe(testId)}"[^>]*>`).exec(markup);
  if (open === null) return null;
  const tag = open[1]!;
  const tagRe = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, "g");
  tagRe.lastIndex = open.index + open[0].length;
  let depth = 1;
  for (let m = tagRe.exec(markup); m !== null; m = tagRe.exec(markup)) {
    if (m[2] === "/") continue; // a self-closed tag opens nothing
    depth += m[1] === "/" ? -1 : 1;
    if (depth === 0) return markup.slice(open.index, m.index + m[0].length);
  }
  throw new Error(`unbalanced <${tag}> for ${testId}`);
}

/** Every element carrying `data-testid="<id>"`, in document order, each as its outer HTML (none: an empty list). */
export function partsOf(markup: string, testId: string): string[] {
  const out: string[] = [];
  let rest = markup;
  for (;;) {
    const part = partOf(rest, testId);
    if (part === null) return out;
    out.push(part);
    rest = rest.slice(rest.indexOf(part) + part.length);
  }
}

/** How many elements carry `data-testid="<id>"`. */
export const countOf = (markup: string, testId: string): number => markup.split(`data-testid="${testId}"`).length - 1;

/** The text a part draws: its text nodes, tags stripped, whitespace collapsed. */
export const textOf = (part: string): string => part.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/** A URL no QR symbol can hold (a version-40 symbol at error correction H takes ~1270 bytes): the encoder throws on it, and the
 *  scoring-qr test's PREMISE proves that from the encoder, not from this length. */
export const LONG_URL = `https://seazn.club/score/dl_${"aB3-_x9Zq".repeat(240)}`;

/** A team colour that clears the board's contrast (4.5:1 against BADMINTON's board, the sport `frameOf` draws by default, and the
 *  line the read model holds a team colour to); `generic-design.test.tsx` guards that from the repo's own contrast function, so a
 *  fixture cannot drift off it. */
export const TEAM_COLOUR = "#e0603f";
/** A second team colour, of another hue, for a test that needs the two sides told apart; it clears the same 4.5:1 (same guard). */
export const TEAM_COLOUR_B = "#4a9be8";

/** A table as the court view hands it for a four-pair league after its day (names already masked, every cell text). */
export const STANDINGS: TvStandings = {
  divisionName: "Mixed doubles",
  pool: null,
  total: 4,
  rows: [
    { rank: "1", name: "R. Kumar / S. Lee", played: "3", points: "9" },
    { rank: "2", name: "L. de Vries / J. Smit", played: "3", points: "6" },
    { rank: "3", name: "M. Bos / T. Mak", played: "3", points: "3" },
    { rank: "4", name: "V. Kok / A. Pal", played: "3", points: "0" },
  ],
};
/** The day-over frame carrying `STANDINGS` (or another table). */
export const standingsFrame = (standings: TvStandings | null = STANDINGS, over: Partial<TvFrame> = {}): TvFrame =>
  frameOf({ state: "standings", match: null, standings, ...over });
