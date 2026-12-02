// The cricket design's ONE overs-notation rule (per-sport overlay T9; WBR I3). The module's summary line writes a WHOLE over
// bare ("180-8 (20)", `oversText`: no remainder, no point), while the engine's scorecard (`total.overs`), the END OF OVER card
// ("17.0 OV"), the bowler's figures, mock v4/v5, the match-screens mock ("ROYALS 180-8 (20.0)") and the marketing chase demo
// all write it "N.0". A part over is already "N.r" and is left as the engine wrote it. Every surface that draws a side's overs
// out of `OverlaySide.sub` goes through here, so the rule has one home: the strip's pill and the innings card (`pillOversOf`),
// and the Result and Stream ended cards' score boxes (`wholeOversSub`).

/** "(16.2)" → "16.2": the engine's overs for a one-innings side. Anything else (a two-innings line "& 80/2", none) draws
 *  no pill rather than a guess. */
export function oversOf(sub: string | undefined): string | null {
  return /^\(([^()\s]+)\)$/.exec(sub ?? "")?.[1] ?? null;
}

/** The overs of `sub` as the engine's scorecard writes them: `oversOf`, with a WHOLE over written "N.0" ("17" → "17.0"; "16.2"
 *  stays). Null where `oversOf` is. Found by the T9 seam walkthrough (CI run 46857222954). */
export function pillOversOf(sub: string | undefined): string | null {
  const overs = oversOf(sub);
  return overs !== null && /^\d+$/.test(overs) ? `${overs}.0` : overs;
}

/** `sub` in its own "(overs)" form with a whole over written N.0: "(20)" → "(20.0)", "(16.2)" and a two-innings "(& 80/2)"
 *  unchanged (a line `oversOf` cannot read is left as it came, never guessed at). Undefined stays undefined. */
export function wholeOversSub(sub: string | undefined): string | undefined {
  const overs = pillOversOf(sub);
  return overs === null ? sub : `(${overs})`;
}
