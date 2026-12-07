// A colour that arrives as DATA (a team's own colour from its entrant, an organisation's brand colour) is painted through an inline
// style, and a server-rendered style attribute is built by concatenation: a value holding a `;` would add declarations of its own.
// The read model already hands only a hex colour that clears the board's contrast, so this is the design's own guard in depth: a
// hex colour passes, anything else is null and the caller falls back to its tone.

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** `colour` when it is a `#rgb` or `#rrggbb` hex colour, else null. */
export function hexOrNull(colour: string | null | undefined): string | null {
  return typeof colour === "string" && HEX.test(colour) ? colour : null;
}
