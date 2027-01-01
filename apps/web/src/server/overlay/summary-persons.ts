// R38 — no raw person id in a summary that leaves the server (per-sport overlay groups 1-2 G2, spec §11.3).
//
// Written for the overlay wire; since 2027-01-01 EVERY public answer that carries a stored summary goes through it: the public fixture
// and schedule API (usecases/public.ts), the match, division and competition pages (public-site/data.ts) and the embeds
// (embed-data.ts). They had sent the summary whole, a name-masked player's real id in it. `public-summary-person-ids-db.test.ts`
// reads each of them for every sport; a new public reader of `summary` owes the strip and a row there. A reader that builds the match
// document strips AFTER it: the document takes the cards' people from the stored summary and names them by the division's policy.
//
// A stored person id is a stable cross-division identifier for exactly the people who withheld their name (the defect
// `makePersonOf` documents at `match-centre.ts`), and the overlay has no use for one: every name it draws is resolved
// through consent (`overlayPersonOf`). But `summary.detail` is the ENGINE's own, passed through whole, and the period
// kernel ships person ids in FIVE of its fields, tennis in three, the set-based kernels in one. This module is the ONE
// stripper. On the overlay it is applied where the projector copies the row's summary onto the wire, so both doors, every cache
// read and a fold fallback go through it (the key comes from the loader, never from the cache — P27).
//
// A keyed table, one row per sport of the registry (`builtinModules`, 11 at engine 11.2.0). Every row is `paths`: group 3 replaced the
// chess row (H2) and the carrom row (H3) that groups 1-2 left owed, and added no second function, so a sport with no row still fails
// closed below.
import { log } from "@/server/logger";

/**
 * Where a person id sits inside `summary.detail`:
 *  - `{ list, keys }`   `detail[list][i][key]` deleted for each key (a list of records);
 *  - `{ drop }`         `detail[drop]` deleted whole (a record keyed BY id, a list of ids, or one id / a record of ids);
 *  - `{ list, each }`   nested: each path applied inside `detail[list][i]` (the walker's own member, review-3 M1; group 3's
 *    carrom row `games[].boards[]` uses it and never widens the type).
 */
export type PersonPath =
  | { list: string; keys: readonly string[] }
  | { drop: string }
  | { list: string; each: readonly PersonPath[] };

export type PersonRow = { paths: readonly PersonPath[] };

/** Chess (`boardgame`): the pairing card's players (`{ home?, away? }`, person ids) and the result's `winnerPerson` (`boardgame.ts` `summary()`). */
const BOARDGAME_PATHS: readonly PersonPath[] = [{ drop: "players" }, { drop: "winnerPerson" }];

/** Carrom: each board's `breakerPerson` / `queenPerson` (two levels deep, `games[].boards[]`) and each umpire penalty's `person`
 *  (`carrom.ts` `summary()`). Every board entry survives with its engine facts, so the position the overlay keys BOARD n by still
 *  counts them. The entrant ids in `winner` / `queenTo` / `breaker` / `firstBreak` are ENTRANT ids, not persons. */
const CARROM_PATHS: readonly PersonPath[] = [
  { list: "games", each: [{ list: "boards", keys: ["breakerPerson", "queenPerson"] }] },
  { list: "penalties", keys: ["person"] },
];

/** The period kernel's person-bearing detail (hockey, ice hockey): `period/kernel.ts` `summary()`. */
const PERIOD_PATHS: readonly PersonPath[] = [
  { list: "suspensions", keys: ["person", "servedBy"] },
  { list: "discipline", keys: ["person", "servedBy"] },
  { list: "goalLog", keys: ["person", "assists"] },
  { list: "shots", keys: ["person", "goalkeeper"] },
  // A sorted list of person ids (`escalationHints`).
  { drop: "escalate" },
];

/** The set-based kernels' (`SetBasedSanctionRec.person`) — `persons` itself is not in their summary. */
const SETBASED_PATHS: readonly PersonPath[] = [{ list: "sanctions", keys: ["person"] }];

/** Tennis (the nested kernel): `persons` is a record KEYED by person id, so its keys are the ids. */
const TENNIS_PATHS: readonly PersonPath[] = [
  { drop: "persons" },
  { list: "sanctions", keys: ["person"] },
  { list: "interruptions", keys: ["person"] },
];

/**
 * One row per registry sport. `football`, `cricket` and `generic` carry no person id in their `detail` (their rows are
 * empty and the sweep in `summary-persons.test.ts` proves it from real ledgers, not from the row).
 */
export const SUMMARY_PERSON_PATHS: Readonly<Record<string, PersonRow>> = {
  hockey: { paths: PERIOD_PATHS },
  icehockey: { paths: PERIOD_PATHS },
  tennis: { paths: TENNIS_PATHS },
  badminton: { paths: SETBASED_PATHS },
  tabletennis: { paths: SETBASED_PATHS },
  volleyball: { paths: SETBASED_PATHS },
  football: { paths: [] },
  cricket: { paths: [] },
  generic: { paths: [] },
  carrom: { paths: CARROM_PATHS },
  // `players`, `winnerPerson` (boardgame.ts).
  boardgame: { paths: BOARDGAME_PATHS },
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A copy of `holder` without `key` (a plain copy-and-delete, so no unused rest binding is left behind). */
function without(holder: Record<string, unknown>, key: string): Record<string, unknown> {
  const out = { ...holder };
  delete out[key];
  return out;
}

/** `detail` with every path applied. A copy along the touched keys only; the input is never mutated. Exported for the
 *  walker's own rows (the nested member, a hostile shape); the table is applied through `stripSummaryPersonIds`. */
export function stripDetailPaths(detail: Record<string, unknown>, paths: readonly PersonPath[]): Record<string, unknown> {
  return paths.reduce<Record<string, unknown>>((acc, path) => applyPath(acc, path), detail);
}

/** `holder` with `path` applied. A copy along the touched keys only; the input is never mutated. */
function applyPath(holder: Record<string, unknown>, path: PersonPath): Record<string, unknown> {
  if ("drop" in path) {
    if (!(path.drop in holder)) return holder;
    return without(holder, path.drop);
  }
  const list = holder[path.list];
  if (list === undefined) return holder;
  // A key the walker cannot prove id-free (present, and no list of records) goes whole — fail closed inside a path too.
  if (!Array.isArray(list)) return without(holder, path.list);
  const stripped = list.map((entry) => {
    if (!isRecord(entry)) return entry;
    if ("keys" in path) {
      const out = { ...entry };
      for (const key of path.keys) delete out[key];
      return out;
    }
    return path.each.reduce<Record<string, unknown>>((acc, inner) => applyPath(acc, inner), entry);
  });
  return { ...holder, [path.list]: stripped };
}

/**
 * The summary with every person id of `sportKey`'s row removed from its `detail`. Pure and idempotent. A non-object
 * summary or detail passes through untouched. A key with NO row drops `detail` whole (fail closed, so no id can leak) and
 * logs the miss by name; the sweep in `summary-persons.test.ts` makes that unreachable for every registered sport.
 */
export function stripSummaryPersonIds<S extends object | null>(
  sportKey: string | null,
  summary: S,
): S {
  if (summary === null || typeof summary !== "object") return summary;
  const detail = (summary as { detail?: unknown }).detail;
  if (!isRecord(detail)) return summary;
  // `Object.hasOwn`: a prototype key (`constructor`, `__proto__`) is no sport's row — a plain index would hand back a function.
  const row = sportKey === null || !Object.hasOwn(SUMMARY_PERSON_PATHS, sportKey) ? undefined : SUMMARY_PERSON_PATHS[sportKey];
  if (row === undefined) {
    log.warn({ sportKey }, "summary-persons: no R38 person-id row for this sport, dropping summary.detail from the public answer");
    return without(summary as Record<string, unknown>, "detail") as S;
  }
  if (row.paths.length === 0) return summary;
  return { ...summary, detail: stripDetailPaths(detail, row.paths) };
}
