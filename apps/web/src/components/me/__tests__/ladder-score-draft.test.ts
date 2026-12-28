// W7b PR 2 T5: what a player types into the result form, and the score that is sent for it. The forms are the sports' own (`finalScoreForm`) and
// every score goes on through `finalScoreEvents`, the module the server records it with, so a field the form names and the server does not read
// fails here. Home is the challenger: each score is typed once by the challenger and once by the player challenged.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import type { AnySportModule } from "@seazn/engine/sport";
import { finalScoreEvents, finalScoreForm, type FinalScoreForm, type FinalScoreInput } from "@/lib/ladder/final-score";
import { draftOf, scoreOf, setRows, winnerOf, type Draft } from "../ladders/score-draft";

const cfgOf = (sport: string, variant: string) => {
  const engine = (builtinModules as readonly AnySportModule[]).find((m) => m.key === sport)!;
  return { ...(engine.variants[variant] as Record<string, unknown>) };
};
const formOf = (sport: string, variant: string): FinalScoreForm => finalScoreForm(sport, cfgOf(sport, variant))!;

/** Typed by the challenger, whose own numbers are the first of each pair. */
const TYPED: { sport: string; variant: string; draft: Draft; sent: FinalScoreInput; winner: "home" | "away" | null }[] = [
  {
    sport: "badminton",
    variant: "bwf",
    draft: { "me.0": "18", "them.0": "21", "me.1": "21", "them.1": "19", "me.2": "21", "them.2": "19" },
    sent: { kind: "sets", sets: [{ home: 18, away: 21 }, { home: 21, away: 19 }, { home: 21, away: 19 }] },
    winner: "home",
  },
  {
    // The second set went to a tie-break, so its points are asked and sent.
    sport: "tennis",
    variant: "tour",
    draft: { "me.0": "6", "them.0": "4", "me.1": "6", "them.1": "7", "me.tb.1": "5", "them.tb.1": "7", "me.2": "7", "them.2": "5" },
    sent: { kind: "sets", sets: [{ home: 6, away: 4 }, { home: 6, away: 7, tiebreak: { home: 5, away: 7 } }, { home: 7, away: 5 }] },
    winner: "home",
  },
  { sport: "football", variant: "11-a-side", draft: { "me.total": "1", "them.total": "1" }, sent: { kind: "totals", home: 1, away: 1 }, winner: null },
  { sport: "boardgame", variant: "classical", draft: { winner: "them" }, sent: { kind: "winner", winner: "away" }, winner: "away" },
  {
    // The other side batted first; 18 overs and 4 balls are 112 balls.
    sport: "cricket",
    variant: "t20",
    draft: { first: "them", "runs.0": "150", "wickets.0": "7", "overs.0": "20", "runs.1": "151", "wickets.1": "4", "overs.1": "18", "balls.1": "4" },
    sent: { kind: "innings", battedFirst: "away", innings: [{ runs: 150, wickets: 7, balls: 120 }, { runs: 151, wickets: 4, balls: 112 }] },
    winner: "home",
  },
];

/** The same match, typed by the other side: every "me" is a "them". */
const swapped = (draft: Draft): Draft =>
  Object.fromEntries(
    Object.entries(draft).map(([key, value]) => {
      const other: Record<string, string> = { me: "them", them: "me" };
      const [head, ...rest] = key.split(".");
      return [[other[head!] ?? head, ...rest].join("."), other[value] ?? value];
    }),
  );

describe("scoreOf: what was typed, as the score of the match", () => {
  it("each kind of form gives the score its sport records, whichever side typed it", () => {
    let checked = 0;
    for (const { sport, variant, draft, sent, winner } of TYPED) {
      const form = formOf(sport, variant);
      for (const [typed, isChallenger] of [[draft, true], [swapped(draft), false]] as const) {
        const score = scoreOf(form, typed, isChallenger);
        expect(score, `${sport}, typed by the ${isChallenger ? "challenger" : "player challenged"}`).toEqual(sent);
        expect(winnerOf(form, score!), sport).toBe(winner);
        expect(finalScoreEvents(sport, cfgOf(sport, variant), score, { home: "c", away: "d" }), sport).toMatchObject({ ok: true });
        checked++;
      }
    }
    expect(checked).toBe(2 * TYPED.length);
    expect(new Set(TYPED.map((t) => t.sent.kind)).size, "every kind of form").toBe(4);
  });

  it("a score that was sent opens in the form as it was typed, for either side, and is sent the same again", () => {
    // A cup match: level after extra time, then the shoot-out.
    const cup = { ...(formOf("football", "11-a-side") as Extract<FinalScoreForm, { kind: "totals" }>), draw: false, shootout: true };
    const opened = [
      ...TYPED.map(({ sport, variant, draft, sent }) => ({ sport, form: formOf(sport, variant), draft, sent })),
      {
        sport: "football, with a shoot-out",
        form: cup,
        draft: { "me.total": "2", "them.total": "2", "me.so": "4", "them.so": "3" },
        sent: { kind: "totals", home: 2, away: 2, shootout: { home: 4, away: 3 } } satisfies FinalScoreInput,
      },
    ];
    let checked = 0;
    for (const { sport, form, draft, sent } of opened) {
      for (const [typed, isChallenger] of [[draft, true], [swapped(draft), false]] as const) {
        const again = draftOf(form, sent, isChallenger);
        expect(again, sport).toMatchObject(typed);
        expect(scoreOf(form, again, isChallenger), sport).toEqual(sent);
        checked++;
      }
    }
    expect(checked).toBe(2 * (TYPED.length + 1));
  });

  it("nothing typed, or half a score, is no score yet", () => {
    for (const { sport, variant, draft } of TYPED) {
      const form = formOf(sport, variant);
      expect(scoreOf(form, {}, true), sport).toBeNull();
      const [first] = Object.keys(draft);
      expect(scoreOf(form, { ...draft, [first!]: "" }, true), `${sport} without ${first}`).toBeNull();
    }
  });
});

describe("setRows: one row for each game to fill in", () => {
  const form = formOf("badminton", "bwf") as Extract<FinalScoreForm, { kind: "sets" }>;
  const rows = (draft: Draft) => setRows(form, draft).length;

  it("two games to start with, the third once it is one all, and none after a match that is over", () => {
    expect(rows({})).toBe(2);
    expect(rows({ "me.0": "21", "them.0": "9", "me.1": "12", "them.1": "21" })).toBe(3);
    expect(rows({ "me.0": "21", "them.0": "9", "me.1": "21", "them.1": "12" })).toBe(2);
  });

  it("a game that holds something stays on the screen, so what is sent is what is seen", () => {
    expect(rows({ "me.0": "21", "them.0": "9", "me.1": "21", "them.1": "12", "me.2": "4" })).toBe(3);
  });

  it("tennis asks for the tie-break only in a set that had one", () => {
    const tennis = formOf("tennis", "tour") as typeof form;
    const asked = setRows(tennis, { "me.0": "7", "them.0": "6", "me.1": "6", "them.1": "4" }).map((r) => r.tiebreak);
    expect(asked).toEqual([true, false]);
  });
});

describe("winnerOf: who won, once the score says so", () => {
  it("says nothing while the match is not over", () => {
    const form = formOf("badminton", "bwf");
    expect(winnerOf(form, { kind: "sets", sets: [{ home: 21, away: 9 }] })).toBeUndefined();
  });
});
