// Groups 1-2 G6 (R59 c) — the Result card's headline FIT: ONE pure step function, the measuring predicate injected so it runs in node.
//
// A long result sentence must not be cut when a shorter honest form exists. The rungs, in order (R59 c; the floor is the overlay's
// FIT floor, 75 %, owned by the caller's predicate — this file never measures):
//   1. the sentence with its method on ONE line ("HARBOUR HAWKS WIN 2 – 1 AFTER EXTRA TIME"), if it fits;
//   2. the method on a SECOND line, the names whole ("HARBOUR HAWKS WIN 2 – 1" over "AFTER EXTRA TIME"), if the sentence fits;
//   3. the sides' box labels (`OverlaySide.short`, R51: the code for any name over `BOX_NAME_MAX_CHARS`) in the sentence, the method
//      still on line 2. Past rung 3 the text ellipsises (CSS) — the function never invents a fourth form.
// A regulation result has NO method, so it never takes a second line: it is rung 1, or rung 3 (the codes) when the names do not fit.
//
// `fits(text)` answers "does this ONE line fit at the floor": the browser child reads a hidden probe's width, a test passes a
// character budget. Pure: the same parts and the same predicate answer the same lines.
export const RESULT_RUNGS = [1, 2, 3] as const;
export type ResultRungNo = (typeof RESULT_RUNGS)[number];

export interface ResultParts {
  /** The sentence for a winner label: `(label) => "{label} WIN 2 – 1"` — the dictionary's word order, so a locale that puts the verb
   *  first needs no code here. */
  sentence: (who: string) => string;
  /** The winner as a card names them (R22 / R37: a team in full, a person initial + surname, a pair each partner). */
  winner: string;
  /** The winner's box label (`OverlaySide.short`, R51). */
  winnerShort: string;
  /** The method line ("AFTER EXTRA TIME", "ON PENALTIES", "IN A SHOOT-OUT"), or null for a regulation result. */
  method: string | null;
}

export interface ResultLines {
  rung: ResultRungNo;
  lines: readonly [string] | readonly [string, string];
}

export function resultLines(parts: ResultParts, fits: (text: string) => boolean): ResultLines {
  const named = parts.sentence(parts.winner);
  if (parts.method === null) {
    if (fits(named)) return { rung: 1, lines: [named] };
    return { rung: 3, lines: [parts.sentence(parts.winnerShort)] };
  }
  if (fits(`${named} ${parts.method}`)) return { rung: 1, lines: [`${named} ${parts.method}`] };
  if (fits(named)) return { rung: 2, lines: [named, parts.method] };
  return { rung: 3, lines: [parts.sentence(parts.winnerShort), parts.method] };
}
