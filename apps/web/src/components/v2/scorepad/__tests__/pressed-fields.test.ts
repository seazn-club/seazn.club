// `pressed-fields.ts` lists the fields a pad fills in by itself. This is what keeps the list honest: press every control that records an entry
// in one tap, on every sport's real pad, and compare its entry before and after. A field that moved without being pressed must be on the list,
// or a double tap on that control records two.
import { describe, expect, it } from "vitest";
import { initSquads, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { foldClient } from "../module-client";
import { pressedFields } from "../pressed-fields";
import { cricketLineups } from "../v3/__tests__/_cricket-fold";
import { resolvePad } from "../v3/registry";
import type { PadHostView } from "../v3/types";

type Entry = { type: string; payload: Record<string, unknown> };
interface Rig {
  cfg?: unknown;
  lineups?: LineupPair;
  /** What the match already holds after its start. */
  played?: Entry[];
  /** What the scorer has picked beside the tiles, by the ball about to be bowled. */
  picks?: (legalBalls: number) => Record<string, string>;
  /** The fields that move by themselves, and so must be on the list. */
  moves: string[];
}
const pair = (entrantId: string) => ({ entrantId, slots: [1, 2].map((i) => ({ personId: `${entrantId}-${i}`, slot: "starting" as const, orderNo: i, pairOrder: i })) });
const RIGS: Record<string, Rig> = {
  football: { moves: [] },
  cricket: {
    lineups: cricketLineups(),
    // The openers for the first ball, then a new bowler at each over's end.
    picks: (balls) => ({ ...(balls === 0 ? { striker: "H-1", nonStriker: "H-2" } : {}), bowler: Math.floor(balls / 6) % 2 === 0 ? "A-11" : "A-10" }),
    moves: ["ballInOver", "bowler", "nonStriker", "over", "striker"],
  },
  boardgame: { moves: [] },
  carrom: { moves: [] },
  generic: { cfg: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false }, moves: [] },
  volleyball: {
    // Beach: indoors the pad names no server.
    cfg: { bestOf: 3, setTo: 21, finalSetTo: 15, records: { timeouts: true, sanctions: true, substitutions: false, expedite: false } },
    lineups: { home: pair("H"), away: pair("A") },
    played: [{ type: "volleyball.rally", payload: { wonBy: "H", serving: "H" } }],
    moves: ["server"],
  },
  badminton: { played: [{ type: "badminton.rally", payload: { wonBy: "H" } }], moves: ["server"] },
  tabletennis: { played: [{ type: "tabletennis.rally", payload: { wonBy: "H", serving: "H" } }], moves: ["server"] },
  tennis: { moves: ["server"] },
  icehockey: { moves: ["at", "to"] },
  hockey: { moves: ["at", "to"] },
};
/** Carrom records nothing in one tap: every tile opens a sheet. */
const SHEETS_ONLY = ["carrom"];

describe("the fields a pad fills in by itself", () => {
  it("every sport is walked", () => expect(Object.keys(RIGS).sort()).toEqual(builtinModules.map((m) => m.key).sort()));

  it.each(Object.entries(RIGS))("%s: a control's entry reads the same on its second tap", (key, rig) => {
    const sport = builtinModules.find((m) => m.key === key)!;
    const cfg = sport.configSchema.parse(rig.cfg ?? {});
    const lineups = rig.lineups ?? defaultLineupPair(sport.positions);
    const skin = resolvePad(key, (k) => k);
    const events: EventEnvelope[] = [];
    const record = (e: Entry) => events.push(makeEnvelope(events.length + 1, e as never));
    for (const e of [{ type: "core.start", payload: {} }, ...(rig.played ?? [])]) record(e);

    const controls = () => {
      const state = foldClient(sport, cfg, lineups, events);
      const view: PadHostView = {
        cfg, state, summary: sport.summary(state as never), phase: "live", band: 3, entitlements: {}, personNames: {}, squads: initSquads(lineups), events,
        contextOverrides: rig.picks?.(events.filter((e) => e.type === "cricket.ball").length) ?? {}, stageKind: null, canOrganise: true, entrantNames: {},
      };
      const entries = new Map<string, Entry>();
      for (const tile of skin.tiles(view)) if ("event" in tile.action && tile.disabled !== true) entries.set(tile.id, tile.action.event as Entry);
      for (const half of skin.scorebug(view).halves) if (half.tappable && half.tapEvent && half.tapSheet === undefined) entries.set(`half-${half.side}`, half.tapEvent as Entry);
      return entries;
    };

    let compared = 0;
    let dice = 7; // the same walk every run
    const [seen, pressed, moved] = [new Set<string>(), new Set<string>(), new Set<string>()];
    let id = "";
    let now = controls();
    for (let i = 0; i < 100 && now.size > 0; i++) {
      const ids = [...now.keys()].filter((id) => id !== "settle"); // it ends the match at once, before anything else is pressed
      // Each control five times running: some fields move only when a game or an over ends.
      if (i % 5 === 0 || !ids.includes(id)) {
        dice = (dice * 1103515245 + 12345) % 2147483648;
        id = ids[Math.floor((dice / 2147483648) * ids.length)]!;
      }
      ids.forEach((each) => seen.add(each));
      pressed.add(id);
      const first = now.get(id)!;
      record(first);
      now = controls();
      const second = now.get(id);
      if (second === undefined) continue; // the control went away with the tap, so there is no second one
      compared++;
      for (const field of new Set([...Object.keys(first.payload), ...Object.keys(second.payload)]))
        if (JSON.stringify(first.payload[field]) !== JSON.stringify(second.payload[field])) moved.add(field);
      expect([second.type, pressedFields(second.type, second.payload)], `${id}, after ${events.length} entries`).toEqual([first.type, pressedFields(first.type, first.payload)]);
    }
    if (SHEETS_ONLY.includes(key)) expect(seen.size).toBe(0);
    else if (key === "boardgame") expect(pressed.size).toBe(1); // its one tap is the result
    else expect([compared > 5, [...pressed].sort()], "taps compared, and no control left out").toEqual([true, [...seen].sort()]);
    expect([...moved].sort(), "what the pad moved by itself").toEqual(rig.moves);
  });

  // Its key opens a sheet, so the walk above does not press it. A second press names the next break, and the clock has gone on.
  it("football: the end of a period reads the same on its second tap", () => {
    const end = (phase: string, addedMinutes: number) => pressedFields("football.period", { phase, addedMinutes, at: { period: "H1", elapsed: 2700 + 60 * addedMinutes } });
    expect(end("HT", 2)).toEqual(end("FT", 3));
  });

  // Two keys on the phone pad, which are the other team's after each kick, with that team's player.
  it("football: Scored, pressed twice in the shoot-out, reads the same for the other team and its player; Missed does not", () => {
    const kick = (payload: Record<string, unknown>) => pressedFields("football.shootout.kick", payload);
    expect(kick({ by: "H", scored: true, person: "H-p9" })).toEqual(kick({ by: "A", scored: true }));
    expect(kick({ by: "H", scored: true })).not.toEqual(kick({ by: "A", scored: false }));
  });

  it.each(["hockey", "icehockey"])("%s: the same two keys, and Retake beside them, which is no attempt that missed", (sport) => {
    const attempt = (payload: Record<string, unknown>) => pressedFields(`${sport}.shootout.attempt`, payload);
    expect(attempt({ by: "H", scored: true, person: "H-p9" })).toEqual(attempt({ by: "A", scored: true, person: "A-p2" }));
    expect(attempt({ by: "H", scored: true })).not.toEqual(attempt({ by: "A", scored: false }));
    expect(attempt({ by: "H", scored: false })).not.toEqual(attempt({ by: "A", scored: false, void: true }));
  });

  // Who serves is asked at Start, and goes out with the first point only.
  it.each(["tabletennis", "volleyball"])("%s: the first point, pressed twice, reads the same without the answer given at Start; the other side's does not", (sport) => {
    const point = (payload: Record<string, unknown>) => pressedFields(`${sport}.rally`, payload);
    expect(point({ wonBy: "H", serving: "A", server: "A-1" })).toEqual(point({ wonBy: "H" }));
    expect(point({ wonBy: "H", serving: "A" })).not.toEqual(point({ wonBy: "A" }));
  });

  // One key on the phone pad, which is the other player's after each point.
  it("table tennis: 13 returns, pressed twice, reads the same for the other player; a point without it does not", () => {
    const point = (payload: Record<string, unknown>) => pressedFields("tabletennis.rally", payload);
    expect(point({ wonBy: "H", serving: "A", server: "A-1", scorer: "H-1", returns: 13 })).toEqual(point({ wonBy: "A", serving: "H", server: "H-1", scorer: "A-1", returns: 13 }));
    expect(point({ wonBy: "H", returns: 13 })).not.toEqual(point({ wonBy: "H" }));
  });

  // The goal that ends a power play is one, and the next is not: the pad works the kind out from who is on the ice.
  it("ice hockey: Goal, pressed twice, reads the same when the first ended the power play; the other team's Goal does not", () => {
    const goal = (payload: Record<string, unknown>) => pressedFields("icehockey.goal", payload);
    expect(goal({ by: "H", kind: "pp" })).toEqual(goal({ by: "H" }));
    expect(goal({ by: "H", kind: "pp" })).not.toEqual(goal({ by: "A", kind: "pp" }));
  });
});
