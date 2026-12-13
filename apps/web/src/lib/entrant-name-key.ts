// What makes two entrant names "the same name" in one division (BUG 6). Import-free: the server, the console and the
// standalone schema generator all read it.

/** The refusal code every door answers with. `extra.name` / `messageArgs.name` carries the name as it was typed. */
export const DUPLICATE_ENTRANT_NAME = "DUPLICATE_ENTRANT_NAME";

/** Case, outer spaces and runs of spaces do not tell two names apart. A blank name has no key and matches nothing. */
export function entrantNameKey(name: string | null | undefined): string {
  return (name ?? "").normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** A refused add, carried as a value rather than a throw, so the form can ask instead of printing an error line. */
export interface DuplicateName {
  duplicateName: string;
}

export function isDuplicateName(v: unknown): v is DuplicateName {
  return typeof v === "object" && v !== null && typeof (v as DuplicateName).duplicateName === "string";
}

/** The refused name when `err` is this refusal (any error shape with `code` and `extra.name`), else null. */
export function duplicateNameFrom(err: unknown): string | null {
  const e = err as { code?: unknown; extra?: { name?: unknown } } | null;
  return e?.code === DUPLICATE_ENTRANT_NAME && typeof e.extra?.name === "string" ? e.extra.name : null;
}

/** For `.catch` on a write: turns this refusal into the value the form asks about, and rethrows everything else. */
export function asDuplicateName(err: unknown): DuplicateName {
  const name = duplicateNameFrom(err);
  if (name === null) throw err;
  return { duplicateName: name };
}
