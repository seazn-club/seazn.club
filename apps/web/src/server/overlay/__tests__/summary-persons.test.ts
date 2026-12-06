// R38 — `stripSummaryPersonIds`, the ONE stripper of person ids from `summary.detail` on the overlay wire (groups 1-2 G2).
//
// Every row folds a REAL ledger from `_ledgers.ts` through the engine's own module, and the engine's own `summary()` is
// what is stripped — the seeded ids are the ones the ledger names, so the proof is two-sided: each id is PRESENT in the
// unstripped summary (the absence below is not vacuous) and ABSENT after. The table is checked against the registry
// itself (`builtinModules`), never against a number typed here.
//
// Not here: the wire through both doors on a real DB (`summary-persons-doors.test.ts`).
import { describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { forEachSport } from "@seazn/engine/testkit";
import { disciplineList } from "@/lib/public-site";
import { log } from "@/server/logger";
import { foldOverlay } from "../load";
import { projectOverlayLiveData } from "../project";
import { SUMMARY_PERSON_PATHS, stripDetailPaths, stripSummaryPersonIds, type PersonPath } from "../summary-persons";
import { AWAY, HOME, PERSON_LEDGERS, newLedger, type PersonLedger } from "./_ledgers";
import { adjust, bankBoard, carromRig, generatorRigs } from "./_carrom-rig";

const text = (v: unknown) => JSON.stringify(v);
/** The sports whose `detail` the engine fills with person ids, and the ones that name no id at all. */
const STRIPPED = ["hockey", "icehockey", "tennis", "badminton", "tabletennis", "volleyball", "boardgame", "carrom"] as const;
const CLEAN = ["football", "cricket", "generic"] as const;

const personLedger = (key: string): PersonLedger => {
  const build = PERSON_LEDGERS[key];
  if (!build) throw new Error(`premise: no person ledger for ${key}`);
  return build();
};

describe("R38 table — the empty cases first", () => {
  it("a null summary, a summary with no detail and a non-object detail pass through untouched", () => {
    expect(stripSummaryPersonIds("hockey", null)).toBeNull();
    const bare = { headline: "0 — 0", perSide: [] };
    expect(stripSummaryPersonIds("hockey", bare)).toBe(bare);
    const odd = { headline: "x", detail: "not an object" };
    expect(stripSummaryPersonIds("hockey", odd)).toBe(odd);
  });

  it("a hockey match before any card, goal or shot has no person to strip: the lists stay empty, only the id list goes", () => {
    const rig = newLedger("hockey", { variant: "fih-shootout" });
    rig.add("core.start", {});
    rig.add("hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    const summary = rig.summary();
    const detail = summary.detail as Record<string, unknown>;
    // The premise: the engine's own empty summary HAS the (empty) id list the strip drops, and no record list holds a row.
    expect(detail.escalate).toEqual([]);
    for (const list of ["suspensions", "discipline", "goalLog", "shots"]) expect(detail[list] ?? [], `empty ${list}`).toEqual([]);
    const kept = { ...detail };
    delete kept.escalate;
    expect(stripSummaryPersonIds("hockey", summary)).toEqual({ ...summary, detail: kept });
  });
});

describe("R38 table — complete over the registry", () => {
  it("every registered sport has a row, and every row names a registered sport", () => {
    const keys = new Set(builtinModules.map((m) => m.key));
    let visited = 0;
    const visits = forEachSport((c) => {
      expect(SUMMARY_PERSON_PATHS[c.key], `registered sport "${c.key}" has no R38 row`).toBeDefined();
      visited++;
    });
    expect(visits, "the sweep visited the whole registry").toBe(builtinModules.length);
    expect(visited).toBeGreaterThan(0);
    for (const key of Object.keys(SUMMARY_PERSON_PATHS)) expect(keys.has(key), `row "${key}" is not a registered sport`).toBe(true);
    expect(Object.keys(SUMMARY_PERSON_PATHS).length).toBe(builtinModules.length);
  });

  it("every registered sport has a person-bearing ledger builder (the sweeps below cover the whole registry, counted)", () => {
    let counted = 0;
    forEachSport((c) => {
      expect(PERSON_LEDGERS[c.key], `no person ledger for "${c.key}"`).toBeDefined();
      counted++;
    });
    expect(counted).toBe(STRIPPED.length + CLEAN.length);
  });
});

describe("R38 strip — the eight sports whose engine detail names persons", () => {
  let checked = 0;
  for (const key of STRIPPED) {
    it(`${key}: every seeded person id is in the engine's summary and gone after the strip`, () => {
      const { rig, personIds } = personLedger(key);
      expect(personIds.length, "premise: the ledger seeds ids").toBeGreaterThan(0);
      const summary = rig.summary();
      const stripped = stripSummaryPersonIds(key, summary);
      for (const id of personIds) {
        expect(text(summary), `premise: ${id} is in the unstripped ${key} summary`).toContain(id);
        expect(text(stripped), `${id} is on the ${key} wire`).not.toContain(id);
        checked++;
      }
      // The strip took the ids and only the ids: the headline, per-side lines and the structural detail are untouched.
      expect(stripped?.headline).toBe(summary.headline);
      expect(stripped?.perSide).toEqual(summary.perSide);
    });
  }
  it("counted: the sweep checked ids in every stripped sport", () => {
    // Run after the per-sport rows above (vitest runs a describe's tests in order); a zero here is a failure.
    expect(checked).toBeGreaterThanOrEqual(STRIPPED.length);
  });

  it("hockey: `escalate` (a sorted list of person ids), `assists` and `servedBy` are the fields that carried them", () => {
    const { rig } = personLedger("hockey");
    const detail = (rig.summary().detail ?? {}) as Record<string, unknown>;
    expect(detail.escalate, "premise: the engine's escalation hint is non-empty").toEqual(["A-p3"]);
    const out = stripSummaryPersonIds("hockey", rig.summary())?.detail as Record<string, unknown>;
    expect("escalate" in out).toBe(false);
    expect(text(out.goalLog)).not.toContain("assists");
    expect(text(out.suspensions)).not.toContain("servedBy");
    expect(text(out.discipline)).not.toContain("servedBy");
    expect(text(out.shots)).not.toContain("goalkeeper");
    // What the overlay DOES read survives: side, classKey, minutes, reason, the stamps.
    expect((out.suspensions as { classKey: string; minutes?: number; reason?: string }[]).map((s) => s.classKey)).toEqual(["yellow", "green"]);
    expect((out.suspensions as { minutes?: number }[])[0]?.minutes).toBe(10);
    expect((out.suspensions as { reason?: string }[])[0]?.reason).toBe("dissent");
    expect(out.strength).toEqual(expect.any(String));
  });

  it("tennis: `persons` is keyed BY person id, so its keys go; sanctions and interruptions lose their person", () => {
    const { rig } = personLedger("tennis");
    const before = (rig.summary().detail ?? {}) as Record<string, unknown>;
    expect(Object.keys(before.persons as object), "premise: persons is keyed by ids").toContain("H-p1");
    const out = stripSummaryPersonIds("tennis", rig.summary())?.detail as Record<string, unknown>;
    expect("persons" in out).toBe(false);
    expect(out.sanctions).toEqual([{ by: "away", level: "warning" }]);
    expect(out.interruptions).toEqual([{ kind: "medical", set: 1, by: "home", duration: 60 }]);
    expect(out.games, "the score structure rides through").toEqual(before.games);
  });
});

describe("R38 strip — chess (boardgame), group 3 H2: `players` and `winnerPerson` go, every other detail key stays", () => {
  it("EMPTY CASE first: a boardgame summary with no `detail`, and one whose detail names no person, pass through unchanged", () => {
    const bare = { headline: "vs", perSide: [] };
    expect(stripSummaryPersonIds("boardgame", bare)).toBe(bare);
    // The engine's own summary before any pairing card or result: colours on, nothing recorded.
    const rig = newLedger("boardgame", { variant: "classical" });
    rig.add("core.start", {});
    const summary = rig.summary();
    const detail = summary.detail as Record<string, unknown>;
    expect(Object.keys(detail), "premise: no person-bearing key before a pairing card or a result").toEqual(["colorOfHome"]);
    expect(stripSummaryPersonIds("boardgame", summary)).toEqual(summary);
  });

  it("the stripped detail equals the engine's minus EXACTLY `players` and `winnerPerson`; the headline, per-side lines and the rest of detail are deep-equal", () => {
    const { rig, personIds } = personLedger("boardgame");
    const summary = rig.summary();
    const detail = summary.detail as Record<string, unknown>;
    // The premise: the ledger drove every key the table names, and the keys the strip must KEEP (method, colour, board, moves).
    for (const key of ["players", "winnerPerson", "method", "colorOfHome", "board", "moves"]) expect(detail, `premise: detail.${key}`).toHaveProperty(key);
    expect(personIds.length, "premise: the ledger seeds ids").toBeGreaterThan(0);
    const out = stripSummaryPersonIds("boardgame", summary) as typeof summary;
    const expected = { ...detail };
    delete expected.players;
    delete expected.winnerPerson;
    expect(out.detail).toStrictEqual(expected);
    expect(out.headline).toBe(summary.headline);
    expect(out.perSide).toEqual(summary.perSide);
    expect(Object.keys(out.detail as object).sort()).toEqual(["board", "colorOfHome", "method", "moves"]);
  });

  it("every id a chess ledger seeds (pairing persons, the winner's person) is in the engine's summary and gone from the whole live data, through the real projector", () => {
    const { rig, personIds } = personLedger("boardgame");
    const bundle = foldOverlay("fx", rig.inputs(), rig.events.length);
    expect(bundle.folded, "premise: folded").not.toBeNull();
    const row = { status: "decided", summary: rig.summary() as never, outcome: null, last_seq: rig.events.length };
    const live = projectOverlayLiveData({ row, folded: bundle.folded, venueTz: "UTC", sportKey: "boardgame" });
    let checked = 0;
    for (const id of personIds) {
      expect(text(row.summary), `premise: ${id} is in the row's summary`).toContain(id);
      expect(text(live), `${id} reached the chess wire`).not.toContain(id);
      checked++;
    }
    expect(checked).toBe(personIds.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("R38 strip — the `[]` rows carry no person id in the engine's own detail (proved from real ledgers)", () => {
  let checked = 0;
  for (const key of CLEAN) {
    it(`${key}: no seeded id is in the unstripped detail, so the empty row is true; a future engine field fails here by name`, () => {
      const { rig, personIds } = personLedger(key);
      expect(personIds.length).toBeGreaterThan(0);
      const summary = rig.summary();
      for (const id of personIds) {
        expect(text(summary.detail ?? null), `${key}'s detail now carries ${id}: it needs an R38 row`).not.toContain(id);
        checked++;
      }
      expect(stripSummaryPersonIds(key, summary)).toBe(summary);
    });
  }
  it("counted", () => expect(checked).toBeGreaterThanOrEqual(CLEAN.length));
});

describe("R38 strip — carrom, group 3 H3: the board players and the penalised person go, every board entry and every other detail key stays", () => {
  interface CarromDetail {
    games: { score: unknown; winner: unknown; boards: Record<string, unknown>[] }[];
    firstBreak: string;
    breaker?: string;
    penalties?: { person?: string; side: string; delta: number }[];
    [key: string]: unknown;
  }
  const PERSON_KEYS = ["breakerPerson", "queenPerson"] as const;

  /** The engine's detail minus EXACTLY the person keys: the oracle the stripped detail must deep-equal. */
  function minusPersons(detail: CarromDetail): CarromDetail {
    return {
      ...detail,
      games: detail.games.map((g) => ({ ...g, boards: g.boards.map((b) => Object.fromEntries(Object.entries(b).filter(([k]) => !(PERSON_KEYS as readonly string[]).includes(k)))) })),
      ...(detail.penalties === undefined ? {} : { penalties: detail.penalties.map((p) => ({ side: p.side, delta: p.delta })) }),
    };
  }

  it("EMPTY CASE first: a carrom summary before any board or adjustment names no person, so nothing is removed and no key is invented", () => {
    const rig = carromRig();
    const summary = rig.summary();
    const detail = summary.detail as CarromDetail;
    expect(detail.games.every((g) => g.boards.length === 0), "premise: no board banked").toBe(true);
    expect("penalties" in detail, "premise: no penalty recorded").toBe(false);
    expect(stripSummaryPersonIds("carrom", summary)).toEqual(summary);
    const bare = { headline: "0 — 0", perSide: [] };
    expect(stripSummaryPersonIds("carrom", bare)).toBe(bare);
  });

  it("the seeded ledger: breakerPerson, queenPerson and the penalty's person are in the engine's detail and gone after the strip; the board entries all survive", () => {
    const { rig, personIds } = personLedger("carrom");
    const summary = rig.summary();
    const detail = summary.detail as CarromDetail;
    // Premises: the ledger drove every key the table names (so the absence below is not vacuous).
    expect(detail.games[0]!.boards[0], "premise: the board names its breaker and its queen coverer").toHaveProperty("breakerPerson");
    expect(detail.games[0]!.boards[0]).toHaveProperty("queenPerson");
    expect(detail.penalties?.[0], "premise: the penalty names its person").toHaveProperty("person");
    const out = stripSummaryPersonIds("carrom", summary) as typeof summary;
    expect(out.detail).toStrictEqual(minusPersons(detail));
    expect(personIds.length, "premise: the ledger seeds ids").toBeGreaterThan(0);
    for (const id of personIds) {
      expect(text(summary), `premise: ${id} is in the unstripped summary`).toContain(id);
      expect(text(out), `${id} on the wire`).not.toContain(id);
    }
    // The board entry the overlay reads (H5's `carromBoardPositionOf` counts them) is still there, with its engine facts.
    const board = (out.detail as CarromDetail).games[0]!.boards[0]!;
    expect(Object.keys(board).sort()).toEqual(["breaker", "points", "queenScored", "queenTo", "winner"]);
    expect((out.detail as CarromDetail).penalties).toEqual([{ side: "away", delta: 1 }]);
    expect(out.headline).toBe(summary.headline);
    expect(out.perSide).toEqual(summary.perSide);
  });

  it("over the engine's generator ledgers: no person key survives on either board or penalty, every other key is deep-equal and every board is kept (counted)", () => {
    let ledgers = 0;
    let boards = 0;
    let penalties = 0;
    let ids = 0;
    for (const rig of generatorRigs(24)) {
      const summary = rig.summary();
      const detail = summary.detail as CarromDetail;
      const out = stripSummaryPersonIds("carrom", summary) as typeof summary;
      const outDetail = out.detail as CarromDetail;
      expect(outDetail).toStrictEqual(minusPersons(detail));
      expect(outDetail.games.map((g) => g.boards.length), "every board entry survives").toEqual(detail.games.map((g) => g.boards.length));
      for (const g of outDetail.games) for (const b of g.boards) for (const key of PERSON_KEYS) expect(key in b, key).toBe(false);
      for (const pen of outDetail.penalties ?? []) expect("person" in pen).toBe(false);
      // Present before, absent after: the premises that make the absence a proof.
      for (const g of detail.games) for (const b of g.boards) for (const key of PERSON_KEYS) if (key in b) ids++;
      for (const pen of detail.penalties ?? []) if (pen.person !== undefined) ids++;
      boards += detail.games.reduce((n, g) => n + g.boards.length, 0);
      penalties += detail.penalties?.length ?? 0;
      ledgers++;
    }
    expect(ledgers, "anti-vacuity: ledgers").toBeGreaterThan(0);
    expect(boards, "anti-vacuity: boards").toBeGreaterThan(0);
    expect(penalties, "anti-vacuity: penalties").toBeGreaterThan(0);
    expect(ids, "anti-vacuity: person keys present before the strip").toBeGreaterThan(0);
  });

  it("a hostile shape fails closed inside the path: `games` that is not a list, `boards` that is not a list and `penalties` that is not a list go whole", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 3, { queenTo: HOME, breaker: "H-p1", queenBy: "H-p2" });
    adjust(rig, AWAY, 1, { person: "A-p1" });
    const summary = rig.summary();
    const detail = summary.detail as CarromDetail;
    let checked = 0;
    for (const [key, hostile] of [["games", { breakerPerson: "H-p1" }], ["penalties", { person: "A-p1" }]] as const) {
      const out = stripSummaryPersonIds("carrom", { ...summary, detail: { ...detail, [key]: hostile } })?.detail as Record<string, unknown>;
      expect(key in out, `${key}: unprovable, dropped whole`).toBe(false);
      checked++;
    }
    const noBoards = stripSummaryPersonIds("carrom", { ...summary, detail: { ...detail, games: [{ score: {}, winner: null, boards: { breakerPerson: "H-p1" } }] } })?.detail as unknown as CarromDetail;
    expect("boards" in noBoards.games[0]!, "boards that is not a list goes whole").toBe(false);
    checked++;
    expect(checked).toBe(3);
  });
});

describe("R38 strip — the walker", () => {
  it("is idempotent", () => {
    const { rig } = personLedger("hockey");
    const once = stripSummaryPersonIds("hockey", rig.summary());
    expect(stripSummaryPersonIds("hockey", once)).toEqual(once);
  });

  it("does not mutate its input", () => {
    const { rig } = personLedger("hockey");
    const summary = rig.summary();
    const copy = structuredClone(summary);
    stripSummaryPersonIds("hockey", summary);
    expect(summary).toEqual(copy);
  });

  it("an unknown sport key drops `detail` whole (fail closed) and the log line names the key", () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    try {
      const { rig } = personLedger("hockey");
      const out = stripSummaryPersonIds("curling", rig.summary()) as Record<string, unknown>;
      expect("detail" in out).toBe(false);
      expect(out.headline, "the rest of the summary is kept").toEqual(expect.any(String));
      expect(JSON.stringify(warn.mock.calls)).toContain("curling");
      // A null key (the loader could not resolve the sport) fails closed the same way.
      const nullKey = stripSummaryPersonIds(null, rig.summary()) as Record<string, unknown>;
      expect("detail" in nullKey).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it("a PROTOTYPE key is no sport's row: `detail` goes whole and nothing throws (an index would hand back Object's own function)", () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    try {
      const { rig } = personLedger("hockey");
      let checked = 0;
      for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
        expect(Object.hasOwn(SUMMARY_PERSON_PATHS, key), `premise: ${key} is no registered sport`).toBe(false);
        expect(key in SUMMARY_PERSON_PATHS, `premise: but the object HAS it on its prototype (the trap)`).toBe(true);
        const out = stripSummaryPersonIds(key, rig.summary()) as Record<string, unknown>;
        expect("detail" in out, `${key}: fail closed`).toBe(false);
        expect(out.headline, `${key}: the rest of the summary is kept`).toEqual(expect.any(String));
        checked++;
      }
      expect(checked, "anti-vacuity: every prototype key was driven").toBe(5);
    } finally {
      warn.mockRestore();
    }
  });

  it("the nested member walks every level: an id two deep goes and its siblings stay", () => {
    // The walker's own row (review-3 M1): group 3's carrom row `games[].boards[]` reuses this member.
    const nested: PersonPath = { list: "games", each: [{ list: "boards", keys: ["p"] }] };
    const detail = { games: [{ no: 1, boards: [{ p: "id-1", coins: 3 }, { p: "id-2", coins: 5 }] }, { no: 2, boards: [{ p: "id-3", coins: 1 }] }] };
    const out = stripDetailPaths(detail, [nested]) as typeof detail;
    expect(text(out)).not.toMatch(/id-[123]/);
    expect(out.games.map((g) => g.boards.map((b) => b.coins))).toEqual([[3, 5], [1]]);
    expect(out.games.map((g) => g.no)).toEqual([1, 2]);
    expect(text(detail), "the input is untouched").toContain("id-3");
  });

  it("a key the walker cannot prove id-free (present, not a list) goes whole", () => {
    const { rig } = personLedger("hockey");
    const summary = rig.summary();
    const hostile = { ...summary, detail: { ...(summary.detail as object), goalLog: { person: "H-p4" } } };
    const out = stripSummaryPersonIds("hockey", hostile)?.detail as Record<string, unknown>;
    expect("goalLog" in out).toBe(false);
    expect(text(out)).not.toContain("H-p4");
  });

  it("the readers of the stripped summary are unchanged: `disciplineList` yields the same (side, classKey) rows", () => {
    let counted = 0;
    for (const key of ["hockey", "icehockey"] as const) {
      const { rig } = personLedger(key);
      const summary = rig.summary();
      const before = disciplineList(summary);
      const after = disciplineList(stripSummaryPersonIds(key, summary));
      expect(before, `premise: ${key} has discipline rows`).not.toBeNull();
      expect(after?.map((e) => [e.side, e.classKey])).toEqual(before?.map((e) => [e.side, e.classKey]));
      expect(after?.every((e) => e.person === undefined)).toBe(true);
      counted += after?.length ?? 0;
    }
    expect(counted).toBeGreaterThan(0);
  });
});

describe("R38 strip — through the REAL projector, no DB (`foldOverlay` → `projectOverlayLiveData`)", () => {
  const ROW = (rig: ReturnType<typeof newLedger>, lastSeq: number) => ({
    status: "in_play",
    summary: rig.summary() as never,
    outcome: null,
    last_seq: lastSeq,
  });

  it("every group 1/2 sport: no seeded id anywhere in the whole live data, while the unstripped row summary names it", () => {
    let checked = 0;
    for (const key of [...STRIPPED]) {
      const { rig, personIds } = personLedger(key);
      const bundle = foldOverlay("fx", rig.inputs(), rig.events.length);
      expect(bundle.folded, `premise: ${key} folded`).not.toBeNull();
      const row = ROW(rig, rig.events.length);
      const live = projectOverlayLiveData({ row, folded: bundle.folded, venueTz: "UTC", sportKey: key });
      for (const id of personIds) {
        expect(text(row.summary), `premise: ${id} is in the row's summary`).toContain(id);
        expect(text(live), `${key}: ${id} reached the overlay wire`).not.toContain(id);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("a FOLD FALLBACK read (no fold) still strips the row's own summary: the key comes from the loader, not the cache (P27)", () => {
    let checked = 0;
    for (const key of ["hockey", "tennis"] as const) {
      const { rig, personIds } = personLedger(key);
      const live = projectOverlayLiveData({ row: ROW(rig, rig.events.length), folded: null, venueTz: "UTC", sportKey: key });
      expect(live.fellBack, "the projector marks nothing; the loader does").toBeUndefined();
      for (const id of personIds) {
        expect(text(live)).not.toContain(id);
        checked++;
      }
      expect(live.summary?.headline).toEqual(expect.any(String));
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("an unresolved sport (null key) fails closed on the wire: no detail at all", () => {
    const { rig, personIds } = personLedger("hockey");
    const live = projectOverlayLiveData({ row: ROW(rig, rig.events.length), folded: null, venueTz: "UTC", sportKey: null });
    expect(live.summary && "detail" in live.summary).toBe(false);
    for (const id of personIds) expect(text(live)).not.toContain(id);
  });
});
