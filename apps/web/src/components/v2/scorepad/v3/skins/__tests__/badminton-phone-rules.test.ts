// The badminton phone board against the laws, over 13,070 match ledgers: every score of a game with either side winning the last rally,
// random matches with cards, Set scores and taps taken back, and matches with an older rally taken back. What each board should say
// comes from `playOut` and `byTheLaws` below, written by hand from the BWF laws (7 scoring, 10 and 11 serving, 16.2 interval). Take
// nothing for them from the skin or from the engine's rules: they would agree with a mistake there. Badminton only, as those laws are.
//
// A normal run checks every fifth ledger. All of them, from apps/web:
//   PAD_RULES_FULL=1 DATABASE_URL= ../../node_modules/.bin/vitest run src/components/v2/scorepad/v3/skins/__tests__/badminton-phone-rules.test.ts --testTimeout=600000
//
// It stops at the first difference and prints that ledger as one line of JSON. To see it again: `check(<the JSON>)` in a test here.
import { isDeepStrictEqual } from "node:util";
import { foldMatch, initSquads, type Lineup, type LineupPair } from "@seazn/engine/core";
import type { ModuleEvent } from "@seazn/engine/sport";
import { badminton } from "@seazn/engine/sports/setbased";
import { makeEnvelope } from "@seazn/engine/testkit";
import { describe, expect, it } from "vitest";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { placeKeys } from "../../phone/place-keys";
import type { PhoneHalvesBoard } from "../../phone/types";
import type { PadHostView } from "../../types";
// The board and the skin import each other. This file loads the board first, badminton-phone.test.ts the skin.
import { badmintonPhoneBoard } from "../badminton-phone";
import { buildTiles, type TFn } from "../badminton";

const FULL = process.env.PAD_RULES_FULL === "1";
/** Odd, because the ledgers come in pairs that differ only in who won the last rally. */
const STEP = FULL ? 1 : 5;
const SEED = 12345;

interface Format {
  bestOf: number;
  setTo: number;
  finalSetTo: number;
  winBy: number;
  cap: number;
}
/** The third part is the id of the entry it takes back: `e-4` is the fifth. */
type Entry = readonly [type: string, payload: Record<string, unknown>, voids?: string];
interface Ledger {
  seed: number;
  format: Format;
  play: "singles" | "doubles";
  events: readonly Entry[];
}

const TO_11: Format = { bestOf: 3, setTo: 11, finalSetTo: 11, winBy: 2, cap: 15 };
const BO5: Format = { ...TO_11, bestOf: 5 };
const FORMATS: readonly Format[] = [
  { bestOf: 3, setTo: 21, finalSetTo: 21, winBy: 2, cap: 30 },
  { bestOf: 3, setTo: 15, finalSetTo: 15, winBy: 2, cap: 21 },
  TO_11,
  { bestOf: 1, setTo: 21, finalSetTo: 21, winBy: 2, cap: 30 },
  BO5,
  { bestOf: 3, setTo: 21, finalSetTo: 11, winBy: 2, cap: 30 },
];
const START: Entry = ["core.start", {}];
const rally = (home: boolean): Entry => ["badminton.rally", { wonBy: home ? "H" : "A" }];

// ---- The laws, by hand. Side 0 is home.

type Score = [home: number, away: number];
interface Position {
  games: Score[];
  points: Score;
  over: boolean;
  server: 0 | 1 | null;
  /** The last rally took its winner to the interval, first. */
  interval: boolean;
}
const other = (side: 0 | 1) => (side === 0 ? 1 : 0);
const gamesWon = (games: readonly Score[], side: 0 | 1) => games.filter((game) => game[side] > game[other(side)]).length;
const targetOf = ({ bestOf, setTo, finalSetTo }: Format, games: readonly Score[]) => (games.length === bestOf - 1 ? finalSetTo : setTo);

/** Null: a point after the match was won, which is no match. */
function playOut(format: Format, entries: readonly Entry[]): Position | null {
  const at: Position = { games: [], points: [0, 0], over: false, server: null, interval: false };
  const endGame = () => {
    const [home, away] = at.points;
    at.games.push([home, away]);
    at.points = [0, 0];
    at.server = home > away ? 0 : 1;
    at.interval = false;
    at.over = Math.max(gamesWon(at.games, 0), gamesWon(at.games, 1)) === (format.bestOf + 1) / 2;
  };
  for (const [type, payload] of entries) {
    if (type === "badminton.rally") {
      if (at.over) return null;
      const winner = payload.wonBy === "H" ? 0 : 1;
      const target = targetOf(format, at.games);
      const mine = ++at.points[winner];
      const theirs = at.points[other(winner)];
      at.server = winner;
      at.interval = mine === Math.ceil(target / 2) && theirs < mine;
      if ((mine >= target && mine - theirs >= format.winBy) || mine === format.cap) endGame();
    } else if (type === "badminton.game.summary") {
      if (at.over) return null;
      at.points = [Number(payload.home), Number(payload.away)];
      endGame();
    }
  }
  return at;
}

/** What still counts: no voids, and nothing they took back. */
function standing(events: readonly Entry[]): Entry[] {
  const voided = new Set(events.map(([, , voids]) => voids));
  return events.filter(([, , voids], i) => voids === undefined && !voided.has(`e-${i}`));
}

function byTheLaws(format: Format, pair: boolean, { games, points, over, server, interval }: Position) {
  const target = targetOf(format, games);
  const mark = Math.ceil(target / 2);
  const [home, away] = points;
  const lead = Math.max(home, away);
  const level = home === away;
  const note =
    lead < mark ? `Interval at ${mark}`
    : interval ? "Interval"
    : level && home === format.cap - 1 ? "Golden point"
    : level && home >= target - 1 ? "Setting"
    : null;
  const half = (side: 0 | 1) => ({
    big: String((over ? games.at(-1)! : points)[side]),
    won: games.reduce((sum, game) => sum + game[side], points[side]),
    serving: !over && server === side ? `Serving, ${points[side] % 2 === 0 ? "right" : "left"}` : null,
    lit: !over && server === side,
    // The last game of a decided match is the big number.
    boxes: (over ? games.slice(0, -1) : games).map((game) => `${game[side]}${game[side] > game[other(side)] ? " won" : ""}`),
    tap: over
      ? null
      : {
          type: "badminton.rally",
          // In singles a side is one player, so who served and who scored are known.
          payload: { wonBy: "HA"[side], ...(pair ? {} : { scorer: ["H1", "A1"][side], ...(server === null ? {} : { server: ["H1", "A1"][server] }) }) },
        },
  });
  return {
    tally: `${gamesWon(games, 0)}:${gamesWon(games, 1)}`,
    left: `Game ${over ? games.length : games.length + 1} of ${format.bestOf}`,
    right: over ? null : note,
    halves: [half(0), half(1)],
    // A game with a rally in it takes no Set score, so there is no key for it.
    keys: over ? [] : ["sanction-home", "sanction-away", ...(lead === 0 ? ["setScore"] : [])],
  };
}

// ---- The board

const t: TFn = (key, vars) => tRuntime(uiEn as Dict, key as MessageKey, vars);
const side = (entrantId: string, ...people: string[]): Lineup => ({ entrantId, slots: people.map((personId, i) => ({ personId, slot: "starting", orderNo: i + 1, pairOrder: i + 1 })) });
const LINEUPS: Record<Ledger["play"], LineupPair> = {
  singles: { home: side("H", "H1"), away: side("A", "A1") },
  doubles: { home: side("H", "H1", "H2"), away: side("A", "A1", "A2") },
};
const configs = new Map<Format, ReturnType<typeof badminton.configSchema.parse>>();
function configOf(format: Format) {
  if (!configs.has(format)) configs.set(format, badminton.configSchema.parse(format));
  return configs.get(format)!;
}

function drawn({ format, play, events: entries }: Ledger): ReturnType<typeof byTheLaws> {
  const cfg = configOf(format);
  const lineups = LINEUPS[play];
  const events = entries.map(([type, payload, voids], seq) => makeEnvelope(seq, { type, payload } as ModuleEvent, voids));
  const view: PadHostView = {
    cfg,
    state: foldMatch(badminton, cfg, lineups, events),
    summary: {},
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: {},
    squads: initSquads(lineups),
    events,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: { home: "Home", away: "Away" },
  };
  const spec = badmintonPhoneBoard(view, t)!;
  const { tally, left, right, halves } = spec.board as PhoneHalvesBoard;
  const { rows, more } = placeKeys(spec.rows, buildTiles(view));
  return {
    tally,
    left,
    right,
    halves: halves.map(({ big, won, serving, lit, periods, tap }) => ({ big, won, serving, lit, boxes: periods.map((period) => `${period.value}${period.won ? " won" : ""}`), tap: tap as never })),
    keys: [...rows.flatMap(({ keys }) => keys.map((key) => (key.kind === "tile" ? key.tile.id : key.kind === "board" ? key.key.id : key.control))), ...more.map(({ id }) => `${id} in More`)],
  };
}

function check(ledger: Ledger): void {
  const { format, play, events } = ledger;
  const expected = byTheLaws(format, play === "doubles", playOut(format, standing(events))!);
  let actual: unknown;
  try {
    actual = drawn(ledger);
  } catch (error) {
    actual = String(error);
  }
  if (isDeepStrictEqual(actual, expected)) return;
  throw new Error(`The board is not what the laws say. Replay:\n${JSON.stringify({ ...ledger, expected, actual })}`);
}

// ---- The ledgers

function everyScore(): Ledger[] {
  const ledgers: Ledger[] = [];
  for (const format of FORMATS) {
    for (const play of ["singles", "doubles"] as const) {
      for (let home = 0; home <= format.cap; home++) {
        for (let away = 0; away <= format.cap; away++) {
          for (const last of [true, false]) {
            if ((last ? home : away) === 0 || (play === "doubles" && (home + away) % 3 !== 0)) continue;
            const [h, a] = last ? [home - 1, away] : [home, away - 1];
            const winners = [...Array(Math.min(h, a)).fill([true, false]).flat(), ...Array(Math.abs(h - a)).fill(h > a), last] as boolean[];
            const events = [START, ...winners.map(rally)];
            if (playOut(format, events) !== null) ledgers.push({ seed: SEED, format, play, events });
          }
        }
      }
    }
  }
  return ledgers;
}

/** The two random groups, from one run of numbers. */
function randomLedgers(): { matches: Ledger[]; olderVoids: Ledger[] } {
  let last = SEED;
  // mulberry32: `Math.imul` keeps every product within what a number can hold, so the run does not fall into a loop.
  const random = () => {
    last = (last + 0x6d2b79f5) | 0;
    let mixed = Math.imul(last ^ (last >>> 15), last | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };

  const matches: Ledger[] = [];
  for (const format of FORMATS) {
    for (let match = 0; match < 14; match++) {
      const events: Entry[] = [START];
      const homeWins = 0.35 + random() * 0.3;
      for (let step = 0; step < 170; step++) {
        const counts = standing(events);
        const { games, points, over } = playOut(format, counts)!;
        const roll = random();
        if (over || (roll < 0.1 && counts.length > 1)) {
          if (over && random() < 0.3) break;
          events.push(["core.void", {}, `e-${events.indexOf(counts.at(-1)!)}`]);
        } else if (roll < 0.14) {
          events.push(["badminton.sanction", { by: random() < 0.5 ? "H" : "A", level: random() < 0.5 ? "warning" : "penalty" }]);
        } else if (points[0] + points[1] === 0 && roll < 0.5) {
          const target = targetOf(format, games);
          const loser = Math.floor(random() * (target - 2));
          events.push(["badminton.game.summary", random() < 0.5 ? { home: target, away: loser } : { home: loser, away: target }]);
        } else {
          events.push(rally(random() < homeWins));
        }
        // Everything near the end of a game, and most of the rest.
        if (step % 2 === 1 || random() < 0.3 || points.some((score) => score >= format.setTo - 2)) {
          matches.push({ seed: SEED, format, play: match % 2 === 0 ? "singles" : "doubles", events: [...events] });
        }
      }
    }
  }

  const olderVoids: Ledger[] = [];
  for (const format of [TO_11, BO5]) {
    for (let match = 0; match < 150; match++) {
      const events: Entry[] = [START];
      const length = 5 + Math.floor(random() * 45);
      while (events.length <= length && !playOut(format, events)!.over) events.push(rally(random() < 0.55));
      // Not one that would end the match before its last rally: that is no match. The last rally itself always can be taken back.
      const takenBack = (): Entry => ["core.void", {}, `e-${1 + Math.floor(random() * (events.length - 1))}`];
      let back = takenBack();
      while (playOut(format, standing([...events, back])) === null) back = takenBack();
      olderVoids.push({ seed: SEED, format, play: "singles", events: [...events, back] });
    }
  }
  return { matches, olderVoids };
}

/** What the ledger ends with: the entry the board has just been given. */
function ending({ format, events }: Ledger): string {
  const [type] = events.at(-1)!;
  if (type !== "core.void") return type;
  const games = (upTo: readonly Entry[]) => playOut(format, standing(upTo))!.games.length;
  return games(events) === games(events.slice(0, -1)) ? type : "core.void across the end of a game";
}

const { matches, olderVoids } = randomLedgers();

describe("the phone board says what the laws say", () => {
  const ACROSS = "core.void across the end of a game";
  // What was checked, by format of play and by what each ledger ends with: in a full run, and in a normal one.
  it.each([
    [
      "every score of a game",
      everyScore(),
      { ledgers: 8720, singles: 6540, doubles: 2180, "badminton.rally": 8720 },
      { ledgers: 1744, singles: 1308, doubles: 436, "badminton.rally": 1744 },
    ],
    [
      "random matches",
      matches,
      { ledgers: 4050, singles: 1942, doubles: 2108, "badminton.rally": 3311, "badminton.game.summary": 77, "badminton.sanction": 157, "core.void": 365, [ACROSS]: 140 },
      { ledgers: 810, singles: 386, doubles: 424, "badminton.rally": 653, "badminton.game.summary": 20, "badminton.sanction": 32, "core.void": 75, [ACROSS]: 30 },
    ],
    ["an older rally taken back", olderVoids, { ledgers: 300, singles: 300, "core.void": 253, [ACROSS]: 47 }, { ledgers: 60, singles: 60, "core.void": 52, [ACROSS]: 8 }],
  ] as const)("%s", (_, ledgers, all, fifth) => {
    const checked: Record<string, number> = {};
    for (let i = 0; i < ledgers.length; i += STEP) {
      const ledger = ledgers[i]!;
      check(ledger);
      for (const what of ["ledgers", ledger.play, ending(ledger)]) checked[what] = (checked[what] ?? 0) + 1;
    }
    expect(checked).toEqual(FULL ? all : fifth);
  });
});
