// G5 pair picker (option B, chosen): three quick-pick chips, the people ADDED MOST RECENTLY (newest first), and a search that
// reaches everyone. The rule is a pure function so it is tested without a browser: the sort key is `created_at` (what
// `GET /persons` returns; the list itself is ordered by `(created_at, id)` ascending, so newest first is that order reversed).
//
// An ordering test must perturb the key it claims to test: the same people (same names, same ids, same array order) get
// different `created_at`s and the answer must follow the dates - not the names, not the ids, not the array position.
import { describe, expect, it } from "vitest";
import { PAIR_MATCHES, PAIR_RECENT, pairChipList } from "../pair-chip-list";

type P = { id: string; full_name: string; created_at: string };
const person = (id: string, full_name: string, created_at: string): P => ({ id, full_name, created_at });
const NONE_HELD = () => false;
const NOBODY_SEATED = new Set<string>();
const ids = (chips: readonly P[]) => chips.map((c) => c.id);

/** Six people in alphabetical (array) order, ids in the same order, dates assigned by the caller (oldest = day 1). */
const SIX = ["ana", "ben", "cy", "dee", "eve", "fay"] as const;
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`;
const six = (dayOf: Record<(typeof SIX)[number], number>): P[] => SIX.map((id) => person(id, id[0]!.toUpperCase() + id.slice(1), day(dayOf[id])));

describe("the pair picker's chips: the three most recently added, newest first", () => {
  it("the constants are the owner's: three recent chips, up to five search matches", () => {
    expect(PAIR_RECENT).toBe(3);
    expect(PAIR_MATCHES).toBe(5);
  });

  it("orders by created_at, newest first - the SAME people with their dates moved about give the answer the dates give", () => {
    // Dates rise with the array (Fay is the newest): the three newest are Fay, Eve, Dee.
    const rising = six({ ana: 1, ben: 2, cy: 3, dee: 4, eve: 5, fay: 6 });
    // The dates fall (Ana is the newest): Ana, Ben, Cy. A sort by name or array position cannot satisfy both this and the one above.
    const falling = six({ ana: 6, ben: 5, cy: 4, dee: 3, eve: 2, fay: 1 });
    // Scrambled: the newest are Cy (day 9), Ana (day 8), Eve (day 7), whatever the names or ids say.
    const scrambled = six({ ana: 8, ben: 2, cy: 9, dee: 1, eve: 7, fay: 3 });
    const results = [
      ids(pairChipList(rising, NOBODY_SEATED, NONE_HELD, "").chips),
      ids(pairChipList(falling, NOBODY_SEATED, NONE_HELD, "").chips),
      ids(pairChipList(scrambled, NOBODY_SEATED, NONE_HELD, "").chips),
    ];
    expect(results).toEqual([
      ["fay", "eve", "dee"],
      ["ana", "ben", "cy"],
      ["cy", "ana", "eve"],
    ]);
    expect(new Set(results.map((r) => r.join())).size, "the three orders differ, so the dates moved the answer").toBe(3);
    // The same people, array order reversed: the dates still decide.
    expect(ids(pairChipList([...scrambled].reverse(), NOBODY_SEATED, NONE_HELD, "").chips)).toEqual(["cy", "ana", "eve"]);
  });

  it("compares moments, not text: a +02:00 stamp is earlier than the Z stamp half an hour after it", () => {
    // 10:00+02:00 is 08:00Z - EARLIER than 09:30Z - though as text "…T10:00…" sorts after "…T09:30…".
    const people = [
      person("early", "Early", "2026-12-15T10:00:00+02:00"),
      person("late", "Late", "2026-12-15T09:30:00.000Z"),
      person("old1", "Old One", "2026-01-01T00:00:00.000Z"),
      person("old2", "Old Two", "2026-01-02T00:00:00.000Z"),
    ];
    expect(ids(pairChipList(people, NOBODY_SEATED, NONE_HELD, "").chips)).toEqual(["late", "early", "old2"]);
  });

  it("the same instant: the later id is the newer, as the list's own (created_at, id) order reads reversed", () => {
    const at = day(10);
    const people = [person("a1", "One", at), person("a3", "Three", at), person("a2", "Two", at), person("a0", "Zero", day(1))];
    expect(ids(pairChipList(people, NOBODY_SEATED, NONE_HELD, "").chips)).toEqual(["a3", "a2", "a1"]);
  });

  it("a date that does not parse ranks oldest instead of throwing or floating to the top", () => {
    const people = [
      person("bad", "Bad Date", "not a date"),
      person("a", "A", day(3)),
      person("b", "B", day(4)),
      person("c", "C", day(5)),
    ];
    expect(ids(pairChipList(people, NOBODY_SEATED, NONE_HELD, "").chips)).toEqual(["c", "b", "a"]);
    // With fewer than three dated people the undated one still fills a chip (it is a person), last.
    expect(ids(pairChipList(people.slice(0, 3), NOBODY_SEATED, NONE_HELD, "").chips)).toEqual(["b", "a", "bad"]);
  });

  it("reports how many people matched before the cut, so the 'no match' message and tests have a count", () => {
    const people = six({ ana: 1, ben: 2, cy: 3, dee: 4, eve: 5, fay: 6 });
    const all = pairChipList(people, NOBODY_SEATED, NONE_HELD, "");
    expect(all.chips).toHaveLength(PAIR_RECENT);
    expect(all.total, "all six were candidates").toBe(6);
  });
});

describe("held players (another entrant of the division has them) and seated players", () => {
  const people = six({ ana: 1, ben: 2, cy: 3, dee: 4, eve: 5, fay: 6 });

  it("free players come first: a newer held player does not take a recent chip while three free ones exist", () => {
    const held = new Set(["fay", "eve"]);
    const { chips } = pairChipList(people, NOBODY_SEATED, (id) => held.has(id), "");
    expect(ids(chips), "the newest two are held, so the three newest FREE players").toEqual(["dee", "cy", "ben"]);
    // Positive pair: nobody held, the same people give the newest three.
    expect(ids(pairChipList(people, NOBODY_SEATED, NONE_HELD, "").chips)).toEqual(["fay", "eve", "dee"]);
  });

  it("held players fill the chips only when fewer than three are free, newest first", () => {
    const held = new Set(["ana", "ben", "cy", "dee"]); // free: eve, fay
    const { chips } = pairChipList(people, NOBODY_SEATED, (id) => held.has(id), "");
    expect(ids(chips), "two free (newest first), then the newest held one").toEqual(["fay", "eve", "dee"]);
    // Everyone held: the three newest held, none dropped.
    expect(ids(pairChipList(people, NOBODY_SEATED, () => true, "").chips)).toEqual(["fay", "eve", "dee"]);
  });

  it("a seated player leaves the list, and the next newest takes the chip", () => {
    const { chips, total } = pairChipList(people, new Set(["fay"]), NONE_HELD, "");
    expect(ids(chips)).toEqual(["eve", "dee", "cy"]);
    expect(total, "five left to pick from").toBe(5);
    expect(ids(pairChipList(people, new Set(["fay", "eve"]), NONE_HELD, "").chips)).toEqual(["dee", "cy", "ben"]);
  });

  it("the empty cases: nobody in Players, and everybody seated, list nothing", () => {
    expect(pairChipList([] as P[], NOBODY_SEATED, NONE_HELD, "")).toEqual({ chips: [], total: 0 });
    expect(pairChipList([] as P[], NOBODY_SEATED, NONE_HELD, "ana")).toEqual({ chips: [], total: 0 });
    expect(pairChipList(people.slice(0, 2), new Set(["ana", "ben"]), NONE_HELD, "")).toEqual({ chips: [], total: 0 });
  });

  it("fewer people than chips: all of them, no padding", () => {
    expect(ids(pairChipList(people.slice(0, 2), NOBODY_SEATED, NONE_HELD, "").chips)).toEqual(["ben", "ana"]);
  });
});

describe("the search reaches every player, not only the recent three", () => {
  // Sixteen people: Player 01..15 added on days 1..15, and "Aaron Oldest", added long before them all, nowhere near the recent three.
  const sixteen: P[] = Array.from({ length: 15 }, (_, i) => person(`p-${String(i + 1).padStart(2, "0")}`, `Player ${String(i + 1).padStart(2, "0")}`, day(i + 1)));
  sixteen.push(person("p-old", "Aaron Oldest", "2020-01-01T00:00:00.000Z"));
  const RECENT = ["p-15", "p-14", "p-13"];

  it("a name typed finds a player outside the recent three (and the empty search shows only the recent three)", () => {
    expect(sixteen).toHaveLength(16);
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "").chips), "premise: at rest, the recent three").toEqual(RECENT);
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "oldest").chips)).toEqual(["p-old"]);
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "  AARON ").chips), "any case, trimmed").toEqual(["p-old"]);
  });

  it("clearing the search returns the three recent; a blank search is no search", () => {
    const searched = pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "player 0");
    expect(ids(searched.chips), "premise: the search showed other people").toEqual(["p-09", "p-08", "p-07", "p-06", "p-05"]);
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "").chips)).toEqual(RECENT);
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "   ").chips)).toEqual(RECENT);
  });

  it("a search shows at most five matches, newest first, and counts them all", () => {
    // "player" matches all fifteen "Player NN" people; five are shown, the five newest.
    const r = pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "player");
    expect(ids(r.chips)).toEqual(["p-15", "p-14", "p-13", "p-12", "p-11"]);
    expect(r.total, "fifteen matched before the cut").toBe(15);
    // A narrower search narrows the five: "player 1" is p-10..p-15 (six), the five newest.
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "player 1").chips)).toEqual(["p-15", "p-14", "p-13", "p-12", "p-11"]);
    // Fewer matches than five: exactly those.
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "player 03").chips)).toEqual(["p-03"]);
  });

  it("matches are free before held, and a held match shows only after the free ones", () => {
    const held = new Set(["p-15", "p-14"]);
    const isHeld = (id: string) => held.has(id);
    const r = pairChipList(sixteen, NOBODY_SEATED, isHeld, "player");
    expect(ids(r.chips), "the two newest are held, so five free ones lead").toEqual(["p-13", "p-12", "p-11", "p-10", "p-09"]);
    // Few matches, some held: the free ones, then the held ones.
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, isHeld, "player 1").chips), "p-10..p-13 free, then the newest held").toEqual(["p-13", "p-12", "p-11", "p-10", "p-15"]);
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, isHeld, "player 14").chips), "only a held player matches: it is still listed, for the caller to grey").toEqual(["p-14"]);
  });

  it("a seated player is not offered by the search either", () => {
    const seated = new Set(["p-old"]);
    expect(pairChipList(sixteen, seated, NONE_HELD, "oldest")).toEqual({ chips: [], total: 0 });
    expect(ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, "oldest").chips), "positive pair: unseated, found").toEqual(["p-old"]);
  });

  it("every one of the sixteen is found by its own name (anti-vacuity: counts what it checked)", () => {
    let found = 0;
    for (const p of sixteen) {
      if (ids(pairChipList(sixteen, NOBODY_SEATED, NONE_HELD, p.full_name).chips).includes(p.id)) found += 1;
    }
    expect(found, "every player is reachable by name").toBe(16);
    expect(found).toBe(sixteen.length);
  });
});
