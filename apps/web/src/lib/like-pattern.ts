/** A "contains" pattern for LIKE/ILIKE that matches `s` LITERALLY. `%` and `_` are wildcards in a pattern, and people type both
 *  ("100% Effort", "john_smith@..."), so unescaped they match rows nobody asked for. `\` is escaped too: it is Postgres's own default
 *  escape character, so a typed one would otherwise swallow the character after it. Use it with `escape '\\'` in the query. */
export function likePattern(s: string): string {
  return "%" + s.replace(/[\\%_]/g, "\\$&") + "%";
}
