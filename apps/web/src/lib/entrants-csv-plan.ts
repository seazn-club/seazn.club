// What a CSV import will send, decided BEFORE any request is made (G5 #328 #329).
//
// The import used to create each unknown player with its own POST before the entrants request, and to send every row blind.
// So a refusal left the players behind, and a second import of the same file resolved each name to the player the first
// one made and met "already on another team" for the whole batch. Here the file is planned first, from what the panel
// already holds (who is in the field, who Players has), and the result is ONE entrants body in which each new player rides
// inline (`new_person`: the server creates them in the entrants' transaction, so a refusal writes nothing at all).
//
// Pure and import-light: it reads two name rules the server already uses, and nothing else.
import { entrantNameKey } from "./entrant-name-key";
import { cleanPersonName, findPersonByName } from "./person-name";

/** One parsed line of the file. */
export interface CsvRow {
  name: string;
  dob?: string;
  gender?: string;
  team?: string;
  seed?: number;
  squad_number?: number;
}

/** What a file makes of its rows: a `team` column makes teams, otherwise each line is one individual. */
export type CsvKind = "individual" | "team";

type MemberBase = { is_captain: false; roles: string[] };
export type CsvMember =
  | ({ person_id: string; squad_number?: number | null } & MemberBase)
  | ({ new_person: { full_name: string; dob?: string; gender?: string }; squad_number?: number | null } & MemberBase);

/** One entrant of the request, shaped as the server's `CreateEntrant` takes it (the panel adds `allow_duplicate` and any override). */
export interface CsvEntrant {
  kind: CsvKind;
  display_name: string;
  seed?: number | null;
  members: CsvMember[];
}

export interface CsvPlan {
  kind: CsvKind;
  /** The entrants to send, in the file's order. Empty means there is nothing to add and NO request is made. */
  entrants: CsvEntrant[];
  /** The names left out, as the file spells them: already in the field, or listed again further down the file. */
  skipped: string[];
}

/**
 * @param field     the entrants still competing (withdrawn and disqualified ones hold no name, as on the server)
 * @param directory the people Players holds: a name found there is that person, any other is created with the entrant
 */
export function planCsvImport(
  rows: readonly CsvRow[],
  field: readonly { display_name: string }[],
  directory: readonly { id: string; full_name: string }[],
): CsvPlan {
  const kind: CsvKind = rows.some((r) => r.team) ? "team" : "individual";
  const skipped: string[] = [];
  const entrants: CsvEntrant[] = [];
  // Entrant names taken so far: the field first, then each one this file adds, so a name listed twice is added once.
  const taken = new Set(field.map((e) => entrantNameKey(e.display_name)));

  const person = (row: CsvRow, squad: boolean): CsvMember => {
    const base: MemberBase = { is_captain: false, roles: [] };
    const squadNumber = squad ? { squad_number: row.squad_number ?? null } : {};
    const existing = findPersonByName(directory, row.name);
    if (existing) return { person_id: existing.id, ...squadNumber, ...base };
    return {
      new_person: {
        full_name: cleanPersonName(row.name),
        ...(row.dob ? { dob: row.dob } : {}),
        ...(row.gender ? { gender: row.gender } : {}),
      },
      ...squadNumber,
      ...base,
    };
  };

  if (kind === "individual") {
    for (const row of rows) {
      const key = entrantNameKey(row.name);
      if (taken.has(key)) {
        skipped.push(cleanPersonName(row.name));
        continue;
      }
      taken.add(key);
      entrants.push({ kind, display_name: row.name, seed: row.seed ?? null, members: [person(row, false)] });
    }
    return { kind, entrants, skipped };
  }

  // Teams: the lines of one team (by its name key) are its members; a line with no team is a team of its own name.
  const teams = new Map<string, { name: string; rows: CsvRow[] }>();
  for (const row of rows) {
    const name = row.team || row.name;
    const key = entrantNameKey(name);
    const team = teams.get(key) ?? { name, rows: [] };
    team.rows.push(row);
    teams.set(key, team);
  }
  // A person listed under two teams would become two different people (an inline player is never merged with another),
  // so the later line is left out and named instead.
  const placed = new Set<string>();
  for (const [key, team] of teams) {
    if (taken.has(key)) {
      skipped.push(cleanPersonName(team.name));
      continue;
    }
    const members: CsvMember[] = [];
    for (const row of team.rows) {
      const who = entrantNameKey(row.name);
      if (placed.has(who)) {
        skipped.push(cleanPersonName(row.name));
        continue;
      }
      placed.add(who);
      members.push(person(row, true));
    }
    if (members.length === 0) {
      skipped.push(cleanPersonName(team.name));
      continue;
    }
    taken.add(key);
    // P2 #18: the team's seed is the first one its lines give (the sample file puts it on the first member's line only), so a
    // file that repeats it on every line reads the same. Before this a team was sent with no seed at all.
    const seed = team.rows.find((r) => r.seed !== undefined)?.seed ?? null;
    entrants.push({ kind, display_name: team.name, seed, members });
  }
  return { kind, entrants, skipped };
}
