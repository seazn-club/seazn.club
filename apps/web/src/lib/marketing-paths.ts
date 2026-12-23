// The marketing pages under app/[lang] that also answer without their language prefix: proxy.ts rewrites the bare path to the visitor's
// language. One list, read by the proxy and by anything that writes a link to such a page in a known language.
import { CONTACT_PATH } from "@/lib/contact";

const MARKETING_UNPREFIXED: ReadonlySet<string> = new Set(["/", "/start", "/play", "/pricing", "/live", "/affiliates", "/affiliates/kit", "/sports", "/tools", "/for", "/pilot", "/alternative", CONTACT_PATH]);
// Marketing trees with sub-paths (e.g. /product/streaming, /sports/cricket, /tools/bracket-generator, /for/leagues, /compare/spreadsheets, /alternative/challonge) —
// prefix match (the exact-match Set can't cover dynamic child routes).
const MARKETING_PREFIXED = ["/product/", "/sports/", "/tools/", "/for/", "/compare/", "/pilot/", "/alternative/"];

/** Is `pathname` a marketing page's path without a language in front (`/pricing`, never `/fr/pricing`)? */
export function isUnprefixedMarketingPath(pathname: string): boolean {
  return MARKETING_UNPREFIXED.has(pathname) || MARKETING_PREFIXED.some((pre) => pathname.startsWith(pre));
}
