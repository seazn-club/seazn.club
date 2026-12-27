// W7b T4b (RB7-D31, owner ruling 320): WHERE a level result is a result, asked in one place.
//
// The engine counts a ladder as a bracket (`BRACKET_KINDS`), because its places are played for one match at a time. A bracket needs
// a winner to send on, so there a level match goes to the sport's deciders or is held for the organiser. A ladder sends nobody on:
// the rulebook records a level match as a draw, the player challenged holds, and nobody moves. So every question about a level
// match - may it stand, is it owed a decision, which deciders does a new stage start with - is asked of a ladder as of a LEAGUE.
//
// Everything else a ladder is (challenges, reach, its order, withdrawal, feed edges) is not asked here. It imports the engine's core
// alone, so the format matrix loads it under plain node (tools/matrix/__tests__/boundary.test.ts).
import { forbidsLevelResult } from "@seazn/engine/core";

/** The stage kind that answers for `kind` wherever the engine settles a level match by kind: itself, and `league` for a ladder. */
export function levelResultKind<K extends string | null | undefined>(kind: K): K | "league" {
  return kind === "ladder" ? "league" : kind;
}

/** A bracket that needs a winner: a bracket kind that is not a ladder. A level match there is never a result. */
export function needsAWinner(kind: string | null | undefined): boolean {
  return forbidsLevelResult(levelResultKind(kind));
}
