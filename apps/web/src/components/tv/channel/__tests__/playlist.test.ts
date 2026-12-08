// The hall TV channel's rotation: what is on the rail, which turn comes next, and what happens to it when a refresh changes
// the list under it. Pure; the expected sequences are the design's (spec §5: Table, Up next, Bracket, Results; Live every other
// turn; 9 s a scene, 10 s a live match).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  LIVE_MS,
  SCENE_MS,
  START,
  bracketTurnOf,
  holdingStartsAt,
  playlistOf,
  railOf,
  slideOfTurn,
  step,
  type Cursor,
  type Playlist,
  type Turn,
} from "../playlist";
import type { ChannelData, DivisionDeck } from "../types";
import { bracketSlide } from "./_bracket";
import { bracket, channel, deck, list, onCourt, staleLive, table } from "./_data";

/** `n` turns forward from `from`: the turns in order, and the cursor after the last. */
function walk(playlist: Playlist, n: number, from: Cursor = START): { turns: Turn[]; cursor: Cursor } {
  const turns: Turn[] = [];
  let cursor = from;
  for (let i = 0; i < n; i++) {
    const next = step(cursor, playlist, 1);
    turns.push(next.turn);
    cursor = next.cursor;
  }
  return { turns, cursor };
}
const keys = (turns: readonly Turn[]) => turns.map((t) => t.key);
/** The cursor with `key` on screen, reached by stepping forward as the screen does. */
function at(playlist: Playlist, key: string): Cursor {
  let cursor = START;
  for (let i = 0; i < 50; i++) {
    const next = step(cursor, playlist, 1);
    cursor = next.cursor;
    if (next.turn.key === key) return cursor;
  }
  throw new Error(`never reached ${key}`);
}
const after = (cursor: Cursor, data: ChannelData) => step(cursor, playlistOf(data), 1).turn.key;

const full = (id: string, over: Partial<DivisionDeck> = {}) => deck(id, [table(`${id}g`), list("upnext"), bracket(`${id}k`), list("results")], over);

describe("the playlist: the empty cases", () => {
  it("empty: no ticked division started and nothing live is one holding turn with no rail", () => {
    for (const data of [channel([]), channel([deck("d1", [table("g"), list("upnext")], { started: false })])]) {
      const playlist = playlistOf(data);
      expect(playlist.live).toEqual([]);
      expect(playlist.main.map((t) => [t.kind, t.key, t.divisionId, t.ms])).toEqual([["holding", "holding", null, SCENE_MS]]);
      expect(railOf(playlist.main[0]!, playlist)).toEqual([]);
      expect(keys(walk(playlist, 3).turns)).toEqual(["holding", "holding", "holding"]);
      expect(step(at(playlist, "holding"), playlist, -1).turn.key).toBe("holding");
    }
  });

  it("a started channel with nothing to show is also the holding turn, never an empty playlist", () => {
    for (const data of [channel([deck("d1", [])]), channel([deck("d1", [staleLive()])])]) {
      expect(keys(playlistOf(data).main)).toEqual(["holding"]);
    }
  });

  it("stepping a playlist with no turn at all is refused by name, never a made-up turn", () => {
    expect(() => step(START, { main: [], live: [] }, 1)).toThrow(/nothing to step through/);
    expect(() => step(START, { main: [], live: [] }, -1)).toThrow(/nothing to step through/);
  });

  it("a match in play is on air even while every cached deck still says not started", () => {
    const playlist = playlistOf(channel([deck("d1", [list("upnext")], { started: false })], [onCourt("f1", "d1")]));
    expect(keys(playlist.main)).toEqual(["d1:upnext"]);
    expect(keys(playlist.live)).toEqual(["live:f1"]);
    const alone = playlistOf(channel([deck("d1", [], { started: false })], [onCourt("f1", "d1")]));
    expect(alone.main, "a live match is never a holding screen").toEqual([]);
    expect(keys(walk(alone, 2).turns)).toEqual(["live:f1", "live:f1"]);
  });

  it("the holding screen's start is the earliest of the divisions, and none once any has started", () => {
    const waiting = (id: string, firstStartsAt: string | null) => deck(id, [], { started: false, firstStartsAt });
    expect(holdingStartsAt(channel([]))).toBeNull();
    expect(holdingStartsAt(channel([waiting("a", null)]))).toBeNull();
    expect(holdingStartsAt(channel([waiting("a", "2026-12-12T10:00:00.000Z"), waiting("b", "2026-12-12T08:00:00.000Z"), waiting("c", null)]))).toBe(
      "2026-12-12T08:00:00.000Z",
    );
    // A started channel shows the holding screen only when it has nothing else: a past start would be a lie there.
    expect(holdingStartsAt(channel([waiting("a", "2026-12-12T10:00:00.000Z"), deck("b", [])]))).toBeNull();
    expect(holdingStartsAt(channel([waiting("a", "2026-12-12T10:00:00.000Z")], [onCourt("f", "a")]))).toBeNull();
  });
});

describe("the playlist: order and rail", () => {
  const rail = (playlist: Playlist, key: string) => railOf([...playlist.main, ...playlist.live].find((t) => t.key === key)!, playlist);

  it("rail order is Table, Up next, Bracket, Results; a scene with nothing is not on it", () => {
    // The deck's own slide order is the builder's (tables, live, results, up next, bracket), never the rail's.
    const data = channel([
      deck("d1", [table("g"), staleLive(), list("results"), list("upnext"), bracket("k")]),
      deck("d2", [table("g2"), list("results")]),
    ]);
    const playlist = playlistOf(data);
    expect(rail(playlist, "d1:table:g:-:1").map((r) => r.kind)).toEqual(["table", "upnext", "bracket", "results"]);
    expect(rail(playlist, "d1:bracket:k").map((r) => [r.kind, r.current])).toEqual([
      ["table", false],
      ["upnext", false],
      ["bracket", true],
      ["results", false],
    ]);
    expect(rail(playlist, "d2:results").map((r) => r.kind), "no up next, no bracket").toEqual(["table", "results"]);
    expect(rail(playlist, "d2:results").every((r) => r.count === null)).toBe(true);
  });

  it("divisions in order, scene by scene", () => {
    const playlist = playlistOf(channel([full("d1"), full("d2")]));
    expect(keys(playlist.main)).toEqual([
      "d1:table:d1g:-:1",
      "d1:upnext",
      "d1:bracket:d1k",
      "d1:results",
      "d2:table:d2g:-:1",
      "d2:upnext",
      "d2:bracket:d2k",
      "d2:results",
    ]);
    expect(playlist.main.map((t) => t.divisionId)).toEqual(["d1", "d1", "d1", "d1", "d2", "d2", "d2", "d2"]);
    expect(keys(walk(playlist, 9).turns)).toEqual([...keys(playlist.main), "d1:table:d1g:-:1"]);
  });

  it("one table a turn: pages and groups follow each other, and the current segment counts them", () => {
    const playlist = playlistOf(channel([deck("d1", [table("a", 1, 2), table("a", 2, 2), table("b"), list("results")])]));
    expect(keys(playlist.main)).toEqual(["d1:table:a:-:1", "d1:table:a:-:2", "d1:table:b:-:1", "d1:results"]);
    expect(rail(playlist, "d1:table:a:-:2")).toEqual([
      { kind: "table", current: true, count: { index: 2, of: 3 } },
      { kind: "results", current: false, count: null },
    ]);
  });

  it("a finished division leads with its champion and keeps table, bracket and results", () => {
    const done = deck("d1", [table("g"), bracket("k"), list("results")], { crown: { kind: "champion", name: "Rao / Iyer" } });
    const playlist = playlistOf(channel([done]));
    expect(playlist.main.map((t) => t.kind)).toEqual(["champion", "table", "bracket", "results"]);
    expect(rail(playlist, "d1:champion").map((r) => [r.kind, r.current])).toEqual([
      ["champion", true],
      ["table", false],
      ["bracket", false],
      ["results", false],
    ]);
  });

  it("every turn's key finds its slide in its own division's deck (champion, live and holding have none)", () => {
    const data = channel([full("d1", { crown: { kind: "champion", name: "x" } }), full("d2")], [onCourt("f1", "d2")]);
    const playlist = playlistOf(data);
    let found = 0;
    for (const turn of [...playlist.main, ...playlist.live]) {
      const slide = slideOfTurn(data, turn);
      if (turn.kind === "champion" || turn.kind === "live") expect(slide).toBeUndefined();
      else {
        const mine = data.divisions.find((d) => d.divisionId === turn.divisionId)!;
        expect(slide).toBe(mine.slides.find((s) => turn.key === `${mine.divisionId}:${s.key}`));
        expect(slide).toBeDefined();
        found++;
      }
    }
    expect(found, "anti-vacuity").toBe(8);
  });
});

describe("the playlist: a bracket takes as many turns as it needs", () => {
  it("a bracket slide with no match is no turn, and no segment on the rail", () => {
    const empty: ReturnType<typeof bracket> = { ...bracket("k"), fixtures: [] } as ReturnType<typeof bracket>;
    const playlist = playlistOf(channel([deck("d1", [table("g"), empty, list("results")])]));
    expect(keys(playlist.main)).toEqual(["d1:table:g:-:1", "d1:results"]);
    expect(railOf(playlist.main[0]!, playlist).map((r) => r.kind)).toEqual(["table", "results"]);
  });

  it("a split bracket is its turns in order, counted on the rail, and each finds its slide and its part", async () => {
    const slide = await bracketSlide("double_elim", 8, { bracketReset: true });
    const data = channel([deck("d1", [table("g"), slide, list("results")]), deck("d2", [bracket("k")])]);
    const playlist = playlistOf(data);
    expect(keys(playlist.main)).toEqual(["d1:table:g:-:1", "d1:bracket:s1:winners", "d1:bracket:s1:losers", "d1:results", "d2:bracket:k"]);
    const rail = (key: string) => railOf(playlist.main.find((t) => t.key === key)!, playlist).find((r) => r.kind === "bracket");
    expect(rail("d1:bracket:s1:winners")).toEqual({ kind: "bracket", current: true, count: { index: 1, of: 2 } });
    expect(rail("d1:bracket:s1:losers")).toEqual({ kind: "bracket", current: true, count: { index: 2, of: 2 } });
    expect(rail("d2:bracket:k")).toEqual({ kind: "bracket", current: true, count: null });

    let checked = 0;
    for (const turn of playlist.main.filter((t) => t.kind === "bracket")) {
      expect(slideOfTurn(data, turn)?.kind).toBe("bracket");
      const part = bracketTurnOf(data, turn)!;
      expect(`${turn.divisionId}:${part.key}`).toBe(turn.key);
      expect(part.fixtures.length).toBeGreaterThan(0);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
    // A table turn has no bracket part.
    expect(bracketTurnOf(data, playlist.main[0]!)).toBeUndefined();
  });

  // Review Focus 4: a refresh that takes the screen's own part away (the stage is gone) steps on, and finds nothing to draw.
  it("a part that vanishes on refresh finds no slide, and the rotation carries on", async () => {
    const slide = await bracketSlide("double_elim", 8, { bracketReset: true });
    const before = channel([deck("d1", [table("g"), slide, list("results")])]);
    const cursor = at(playlistOf(before), "d1:bracket:s1:losers");
    const gone = channel([deck("d1", [table("g"), list("results")])]);
    const turn = playlistOf(before).main.find((t) => t.key === "d1:bracket:s1:losers")!;
    expect(slideOfTurn(gone, turn)).toBeUndefined();
    expect(bracketTurnOf(gone, turn)).toBeUndefined();
    expect(after(cursor, gone)).toBe("d1:results");
  });
});

describe("the playlist: live matches", () => {
  const data = channel(
    [deck("d1", [table("g"), list("upnext"), list("results")]), deck("d2", [])],
    [onCourt("f1", "d1"), onCourt("f2", "d2"), onCourt("f3", "d1")],
  );

  it("live comes every other turn, one match per turn in start order, rail reads 2 of 3", () => {
    const playlist = playlistOf(data);
    expect(keys(playlist.live), "the list's own order: the server's start order").toEqual(["live:f1", "live:f2", "live:f3"]);
    expect(keys(walk(playlist, 8).turns)).toEqual([
      "d1:table:g:-:1",
      "live:f1",
      "d1:upnext",
      "live:f2",
      "d1:results",
      "live:f3",
      "d1:table:g:-:1",
      "live:f1",
    ]);
    expect(railOf(playlist.live[1]!, playlist)).toEqual([{ kind: "live", current: true, count: { index: 2, of: 3 } }]);
    // A live match of a division with scenes keeps them on the rail, ahead of Live.
    expect(railOf(playlist.live[2]!, playlist).map((r) => [r.kind, r.current, r.count])).toEqual([
      ["table", false, null],
      ["upnext", false, null],
      ["results", false, null],
      ["live", true, { index: 3, of: 3 }],
    ]);
    // Off the live turn, Live is on the rail with no count.
    expect(railOf(playlist.main[0]!, playlist).at(-1)).toEqual({ kind: "live", current: false, count: null });
    // One match live: nothing to count.
    const one = playlistOf(channel(data.divisions, [onCourt("f1", "d1")]));
    expect(railOf(one.live[0]!, one).at(-1)).toEqual({ kind: "live", current: true, count: null });
  });

  it("9000 ms a scene, 10000 ms a live match", () => {
    const playlist = playlistOf(data);
    expect([SCENE_MS, LIVE_MS]).toEqual([9_000, 10_000]);
    expect(playlist.main.length).toBeGreaterThan(0);
    expect(playlist.live.length).toBeGreaterThan(0);
    expect(playlist.main.every((t) => t.ms === 9_000)).toBe(true);
    expect(playlist.live.every((t) => t.ms === 10_000 && t.kind === "live")).toBe(true);
    expect(playlist.live.map((t) => t.divisionId)).toEqual(["d1", "d2", "d1"]);
  });

  it("the deck's own cached in-play slide is never a turn: live is the read's own list", () => {
    const playlist = playlistOf(channel([deck("d1", [staleLive(), list("results")])]));
    expect(keys(playlist.main)).toEqual(["d1:results"]);
    expect(playlist.live).toEqual([]);
  });
});

describe("the playlist: a refresh under the turn on screen (Review Focus 4)", () => {
  const base = channel([full("d1"), full("d2"), full("d3")]);
  const without = (data: ChannelData, divisionId: string, slideKey: string): ChannelData => ({
    ...data,
    divisions: data.divisions.map((d) => (d.divisionId === divisionId ? { ...d, slides: d.slides.filter((s) => s.key !== slideKey) } : d)),
  });

  it("the scene on screen disappears: the next step is the one after it in order, not the first", () => {
    const cursor = at(playlistOf(base), "d2:upnext");
    expect(after(cursor, without(base, "d2", "upnext"))).toBe("d2:bracket:d2k");
    // The last scene of the last division vanishes: round to the first, there being nothing after it.
    expect(after(at(playlistOf(base), "d3:results"), without(base, "d3", "results"))).toBe("d1:table:d1g:-:1");
  });

  it("the first of two tables disappears: the second, which took its place, is next", () => {
    const two = channel([deck("d1", [table("a"), table("b"), list("results")])]);
    expect(after(at(playlistOf(two), "d1:table:a:-:1"), without(two, "d1", "table:a:-:1"))).toBe("d1:table:b:-:1");
  });

  it("a scene added before it does not move the screen", () => {
    const before = channel([deck("d1", [table("b"), list("results")])]);
    const now = channel([deck("d1", [table("a"), table("b"), list("upnext"), list("results")])]);
    // An up next between is simply visited in its place; the new earlier table is not gone back to.
    expect(after(at(playlistOf(before), "d1:table:b:-:1"), now)).toBe("d1:upnext");
    expect(after(at(playlistOf(before), "d1:results"), now)).toBe("d1:table:a:-:1");
    // A division published ahead of this one (the competition's own order) moves nothing either.
    const later = channel([full("d2"), full("d3")]);
    expect(after(at(playlistOf(later), "d2:upnext"), base)).toBe("d2:bracket:d2k");
  });

  it("an earlier division is unticked: the rotation carries on where it was", () => {
    const cursor = at(playlistOf(base), "d3:table:d3g:-:1");
    expect(after(cursor, channel([full("d2"), full("d3")]))).toBe("d3:upnext");
  });

  it("the division on screen is unticked: the next one starts from its first scene", () => {
    const cursor = at(playlistOf(base), "d2:bracket:d2k");
    expect(after(cursor, channel([full("d1"), full("d3")]))).toBe("d3:table:d3g:-:1");
    // The same when a refresh leaves that division with nothing at all to show.
    expect(after(cursor, channel([full("d1"), deck("d2", []), full("d3")]))).toBe("d3:table:d3g:-:1");
    // And stepping back goes to the end of the one before.
    expect(step(cursor, playlistOf(channel([full("d1"), full("d3")])), -1).turn.key).toBe("d1:results");
  });

  it("the last live match ends mid-turn: the next turn is the main one", () => {
    const live = channel(base.divisions, [onCourt("f1", "d1")]);
    const cursor = at(playlistOf(live), "live:f1");
    expect(cursor.showing).toBe("live");
    expect(after(cursor, base), "the one after the scene shown before the match").toBe("d1:upnext");
  });

  it("one of several live matches ends mid-turn: the main turn, then the match that was next", () => {
    const three = channel(base.divisions, [onCourt("f1", "d1"), onCourt("f2", "d1"), onCourt("f3", "d1")]);
    const cursor = at(playlistOf(three), "live:f2");
    const two = playlistOf(channel(base.divisions, [onCourt("f1", "d1"), onCourt("f3", "d1")]));
    expect(keys(walk(two, 2, cursor).turns)).toEqual(["d1:bracket:d1k", "live:f3"]);
  });

  it("a match goes live: it is the very next turn", () => {
    const cursor = at(playlistOf(base), "d1:upnext");
    expect(after(cursor, channel(base.divisions, [onCourt("f9", "d2")]))).toBe("live:f9");
  });

  it("a division starts under the holding screen: its first scene is next", () => {
    const holding = channel([deck("d1", [list("upnext")], { started: false })]);
    expect(after(at(playlistOf(holding), "holding"), channel([full("d1")]))).toBe("d1:table:d1g:-:1");
  });

  it("stepping back reverses stepping forward", () => {
    const arbitrary = fc.record({
      divisions: fc.array(
        fc.record({ crown: fc.boolean(), tables: fc.nat(2), upnext: fc.boolean(), bracket: fc.boolean(), results: fc.boolean() }),
        { minLength: 1, maxLength: 4 },
      ),
      live: fc.nat(4),
    });
    let checked = 0;
    fc.assert(
      fc.property(arbitrary, ({ divisions, live }) => {
        const data = channel(
          divisions.map((d, i) =>
            deck(
              `d${i}`,
              [
                ...Array.from({ length: d.tables }, (_, j) => table(`g${j}`)),
                ...(d.upnext ? [list("upnext")] : []),
                ...(d.bracket ? [bracket("k")] : []),
                ...(d.results ? [list("results")] : []),
              ],
              { crown: d.crown ? { kind: "champion", name: "x" } : null },
            ),
          ),
          Array.from({ length: live }, (_, i) => onCourt(`f${i}`, "d0")),
        );
        const playlist = playlistOf(data);
        const n = 2 * (playlist.main.length + playlist.live.length) + 3;
        const { turns, cursor } = walk(playlist, n);
        let c = cursor;
        for (let i = n - 2; i >= 0; i--) {
          const back = step(c, playlist, -1);
          expect(back.turn.key).toBe(turns[i]!.key);
          c = back.cursor;
          checked++;
        }
        // Forward again from where the walk back ended: the same road.
        expect(keys(walk(playlist, n - 1, c).turns)).toEqual(keys(turns.slice(1)));
      }),
      { numRuns: 200 },
    );
    console.log(`playlist: ${checked} backward steps checked`);
    expect(checked).toBeGreaterThan(0);
  });
});
