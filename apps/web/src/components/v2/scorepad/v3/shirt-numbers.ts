// Shirt numbers for the sentence a pad says about an entry: "#9 Silva". One place for every sport, because the last line and
// the list of entries say a player the same way in all of them.
import type { SquadState } from "@seazn/engine/core";

/** Person id to shirt number, as it is said. Only the people who have one. */
export type ShirtNumbers = Readonly<Record<string, string>>;

export function shirtNumbersOf(squads: SquadState): ShirtNumbers {
  const numbers: Record<string, string> = {};
  for (const { members } of [squads.home, squads.away]) {
    for (const { personId, squadNumber } of members) {
      if (squadNumber !== undefined) numbers[personId] = String(squadNumber);
    }
  }
  return numbers;
}

/** People in the order of their shirts. Who has none comes after them, in the order given. */
export function byShirt(ids: readonly string[], numbers: ShirtNumbers): string[] {
  const shirt = (id: string) => Number(numbers[id] ?? Infinity);
  return [...ids].sort((a, b) => (shirt(a) === shirt(b) ? 0 : shirt(a) - shirt(b)));
}

/** "#9 Silva", or the name alone for a player without a number. */
export function numberedName(name: string, personId: string, numbers: ShirtNumbers | undefined): string {
  const number = numbers?.[personId];
  return number === undefined ? name : `#${number} ${name}`;
}
