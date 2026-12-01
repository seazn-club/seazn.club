// Per-sport overlay T6a (R22, owner 2026-11-29): the cricket design draws every player as initial + surname —
// "Ravi Okafor" → "R. Okafor". The name arrives consent-resolved (`liveFromScorecard`'s `nameOf`); this only shortens it.

/**
 * The first token's first character, a full stop, then every other token: "Muhammad Abdurrahman Siddiqui" →
 * "M. Abdurrahman Siddiqui". One token is drawn unchanged; whitespace collapses; a blank name answers "" so the caller
 * draws no name (the batter keeps their figures).
 */
export function initialSurname(name: string): string {
  const tokens = name.trim().split(/\s+/).filter((t) => t !== "");
  if (tokens.length === 0) return "";
  if (tokens.length === 1) return tokens[0]!;
  // `Array.from` splits by code point, so an astral first letter is never cut in half.
  const initial = Array.from(tokens[0]!)[0]!;
  return `${initial}. ${tokens.slice(1).join(" ")}`;
}
