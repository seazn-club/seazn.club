// W6 app PR B, Task 4 (X-DE-13, X-DE-14; RB6-F1..F4, R3, R7): a finished double elimination's places, READ FROM THE RULEBOOK's oracle
// (`placesRB6`, packages/reference) over who went out where, taken off the STORED rows' own outcomes — never from the stage_completed
// event, `bracketRanks`, or a stored snapshot. Written for the forfeit tests, whose entrants leave a bracket in four different ways:
//  - lost a played or forfeited LOSERS'-bracket line: out in that line's round (the stored `ext_key` round: `lb-r{k}-i{j}` is LB round k + 1);
//  - lost a WINNERS'-bracket line by a reason that takes them out of the stage (`withdrew`, `disqualified`): out where the seat vacated
//    (`vacatedLbRoundRB6`); a one-loss forfeit or a played loss DROPS them, so the WB row names no exit;
//  - both sides of a double walkover: out in that line's round (a WB line's vacated LB round);
//  - left a seat before it was played (a `vacated` entry the test names): out where the seat vacated.
// A bye names no loser. The deciding match is the reset when it holds an outcome, else the grand final. A deciding match stored as a double
// walkover (W6 Task 5b: both finalists left before it) is a VACANT title over its two seats - nobody 1st, both 2nd (RB6-R7).
import { expect } from "vitest";
import { parseExtKey } from "@/server/engine-db/competition";
import { loserDropsRB6, placesRB6, vacatedLbRoundRB6, type DoubleElimTitle, type LoserReason } from "../../../../../../../packages/reference/src/index.ts";
import type { FixtureRow } from "./w2b-rig";

export interface Vacated {
  entrantId: string;
  /** The lane and the 1-BASED round of the seat they were in when they left (RB6-R7). */
  lane: "WB" | "LB";
  round: number;
}

export interface PlacesReading {
  title: DoubleElimTitle;
  places: ReadonlyMap<string, number>;
  /** How many exits were found (anti-vacuity: a reading that placed nobody out is a failure). */
  exits: number;
}

const roundOfKey = (extKey: string, lane: "wb" | "lb"): number => {
  const m = new RegExp(`^${lane}-r(\\d+)-i\\d+$`).exec(extKey);
  if (m === null) throw new Error(`rig: ${extKey} is not a ${lane} key`);
  return Number(m[1]) + 1;
};

/** The reason an organiser's forfeit was recorded under, as the oracle's `LoserReason`: a typed award's own reason; a legacy forfeit win. */
const reasonOf = (r: FixtureRow): LoserReason | null => {
  const o = r.outcome;
  if (o === null) return null;
  if (o.kind === "award" && typeof o.loser === "string") return o.reason as LoserReason;
  if (o.kind === "win" && (o.method === "forfeit" || o.method === "walkover")) return "legacy_forfeit_win";
  if (o.kind === "win") return "played";
  return null;
};

export function rulebookPlaces(rows: readonly FixtureRow[], entrantIds: readonly string[], vacated: readonly Vacated[] = []): PlacesReading {
  const exits: { entrantId: string; lbRound: number | "deciding" }[] = [];
  for (const r of rows) {
    const lane = parseExtKey(r.ext_key).bracket;
    const o = r.outcome;
    if (o === null) continue;
    if (lane === "LB") {
      const lbRound = roundOfKey(r.ext_key!, "lb");
      if (o.kind === "double_walkover") {
        for (const id of [r.home_entrant_id, r.away_entrant_id]) if (id !== null) exits.push({ entrantId: id, lbRound });
      } else if (typeof o.loser === "string" && (o.kind === "win" || o.kind === "award") && [r.home_entrant_id, r.away_entrant_id].includes(o.loser)) {
        // A loser who holds a seat in the row is out in it (RB6-F3: the second loss, whatever the reason). An award naming a loser
        // who holds NO seat (a credited walkover over a departed winner, ruling 116) names nobody out here: they left earlier.
        exits.push({ entrantId: o.loser, lbRound });
      }
    } else if (lane === "WB") {
      const wbRound = roundOfKey(r.ext_key!, "wb");
      if (o.kind === "double_walkover") {
        for (const id of [r.home_entrant_id, r.away_entrant_id]) {
          if (id !== null) exits.push({ entrantId: id, lbRound: vacatedLbRoundRB6({ lane: "WB", round: wbRound }) });
        }
      } else if (typeof o.loser === "string" && [r.home_entrant_id, r.away_entrant_id].includes(o.loser)) {
        const reason = reasonOf(r);
        if (reason !== null && loserDropsRB6("double_elim", "WB", reason) === "out") {
          exits.push({ entrantId: o.loser, lbRound: vacatedLbRoundRB6({ lane: "WB", round: wbRound }) });
        }
      }
    }
  }
  for (const v of vacated) exits.push({ entrantId: v.entrantId, lbRound: vacatedLbRoundRB6({ lane: v.lane, round: v.round }) });
  const reset = rows.find((r) => r.ext_key === "gf-reset");
  const deciding = reset?.outcome ? reset : rows.find((r) => r.ext_key === "gf");
  if (deciding?.outcome == null) throw new Error("rig: the deciding match has no outcome");
  let title: DoubleElimTitle;
  if (deciding.outcome.kind === "double_walkover") {
    // W6 Task 5b (X-CH-9 <- RB6-C4): a deciding match both sides walked from crowns nobody - the title is vacant and its two seats are 2nd (RB6-R7).
    if (deciding.home_entrant_id === null || deciding.away_entrant_id === null) throw new Error("rig: a vacant deciding match holds both seats");
    title = { kind: "vacant", finalists: [deciding.home_entrant_id, deciding.away_entrant_id] };
  } else {
    if (typeof deciding.outcome.winner !== "string") throw new Error("rig: the deciding match has no winner");
    title = {
      kind: "champion",
      champion: deciding.outcome.winner,
      runnerUp: typeof deciding.outcome.loser === "string" ? deciding.outcome.loser : null,
    };
  }
  const finalists: string[] = title.kind === "vacant" ? [...title.finalists] : [title.champion, ...(title.runnerUp === null ? [] : [title.runnerUp])];
  const places = placesRB6({ title, exits: [...exits, ...finalists.map((entrantId) => ({ entrantId, lbRound: "deciding" as const }))] });
  expect([...places.keys()].sort(), "rig: the rulebook placed every entrant exactly once").toEqual([...entrantIds].sort());
  return { title, places, exits: exits.length };
}
