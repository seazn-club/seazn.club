// The one number a public profile gives a sport (spec 2026-12-22, Part 3 "Headline number per sport", settled item 7). The expected
// readings are the approved mockup's (section 7, one sport to eleven), never the module's own answer.
import { describe, expect, it } from "vitest";
import { sportHeadline, type SportHeadline } from "../player-headline";

/** As the career read lists them: declared order, a figure of nought left out. */
const sport = (sport_key: string, figures: Record<string, number>, matches = 9, unitsPlayed = 0) => ({
  sport_key,
  matches,
  unitsPlayed,
  metrics: Object.entries(figures).filter(([, value]) => value !== 0).map(([key, value]) => ({ key, label: `label of ${key}`, value })),
});

describe("sportHeadline", () => {
  const rows: [string, ReturnType<typeof sport>, SportHeadline][] = [
    ["chess, won and lost", sport("boardgame", { games: 12, wins: 8, losses: 4 }, 12), { kind: "results", won: 8, drawn: null, lost: 4 }],
    ["chess, with draws", sport("boardgame", { games: 12, wins: 5, draws: 6, losses: 1 }, 12), { kind: "results", won: 5, drawn: 6, lost: 1 }],
    ["chess, nothing lost", sport("boardgame", { games: 3, wins: 3 }, 3), { kind: "results", won: 3, drawn: null, lost: 0 }],
    ["chess, nothing won", sport("boardgame", { games: 2, losses: 2 }, 2), { kind: "results", won: 0, drawn: null, lost: 2 }],
    ["another sport", sport("generic", { points: 40, wins: 1, losses: 1 }, 2), { kind: "results", won: 1, drawn: null, lost: 1 }],
    ["carrom records no losses", sport("carrom", { boards_won: 7, wins: 3 }), { kind: "results", won: 3, drawn: null, lost: null }],
    ["table tennis", sport("tabletennis", { points_won: 90, sets_won: 5, sets_lost: 9 }, 4, 14), { kind: "games", won: 5, lost: 9 }],
    ["badminton", sport("badminton", { points_won: 90, sets_won: 1, sets_lost: 2 }, 1, 3), { kind: "games", won: 1, lost: 2 }],
    ["tennis", sport("tennis", { aces: 2, sets_won: 6, sets_lost: 3, games_won: 40 }, 4, 9), { kind: "sets", won: 6, lost: 3 }],
    ["volleyball", sport("volleyball", { serves: 12, sets_won: 4, sets_lost: 2 }, 2, 6), { kind: "sets", won: 4, lost: 2 }],
    ["cricket", sport("cricket", { runs: 40, balls_faced: 31 }), { kind: "stat", label: "label of runs", value: 40 }],
    ["football", sport("football", { goals: 7, assists: 2 }), { kind: "stat", label: "label of goals", value: 7 }],
    ["hockey", sport("hockey", { goals: 5 }), { kind: "stat", label: "label of goals", value: 5 }],
    ["ice hockey", sport("icehockey", { goals: 2, points: 3 }), { kind: "stat", label: "label of goals", value: 2 }],
    ["a defender with no figure", sport("football", {}, 6), { kind: "matches", value: 6 }],
    ["a sport no longer offered", sport("gone", {}, 2), { kind: "matches", value: 2 }],
    // Figures that leave out some of the matches would contradict the results listed under them.
    ["a loss nobody is credited with", sport("generic", { wins: 11 }, 12), { kind: "matches", value: 12 }],
    ["draws and losses short of the matches", sport("boardgame", { wins: 1, draws: 1, losses: 1 }, 4), { kind: "matches", value: 4 }],
    ["games of some of the matches", sport("badminton", { points_won: 84, sets_won: 4 }, 3, 6), { kind: "matches", value: 3 }],
    ["sets of some of the matches", sport("tennis", { sets_won: 2, sets_lost: 1 }, 2, 5), { kind: "matches", value: 2 }],
  ];

  it.each(rows)("%s", (_, given, expected) => {
    expect(sportHeadline(given)).toEqual(expected);
  });

  it("covers every sport in the approved mockup", () => {
    expect(new Set(rows.map(([, given]) => given.sport_key)).size).toBe(12);
  });
});
