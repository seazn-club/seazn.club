// No plan wording reaches a player (plan limits PR 2, task B4). A player meets the entrant limit as "Full · join the waiting list" and
// nothing else: the plan's name, its limits, what Pro would raise and what the card fee would drop to are for the ORGANISER's desk.
// This is the scanner the smoke sweep and the e2e sweep point at every public page a player can open, in every language.
//
// Import-free on purpose (like `online-chess-cap.ts`): the smoke suite runs under bare node, which cannot resolve `@/`.
//
// WHAT IT LOOKS FOR, two ways, so a leak of either kind is caught:
//   1. the organiser's own plan-cap sentences, read from the dictionaries the caller hands in (`planCapFragments`): if the desk's
//      "Pro raises this to ..." ever renders on a player's page, its fixed words are found by what they ARE, not by a list kept here;
//   2. upgrade wording in each language (`PLAN_WORDS`): "Upgrade to Pro" and its translations, "Go Pro", the plan's name used as a
//      product, "your plan". A club that merely has "Community" or "Pro" in its name is not plan wording and is not matched.
// An empty page is counted, never passed over: a sweep that read nothing has proved nothing.

export type PlanCopyLocale = "en" | "es" | "fr" | "nl";

export interface PlayerPage {
  /** Where the text came from (a route, a label): named in a finding. */
  where: string;
  locale: string;
  text: string;
}

export interface PlanCopyFinding {
  where: string;
  locale: string;
  /** The words that matched. */
  match: string;
}

export interface PlayerCopyScan {
  /** Pages read, the empty ones included. */
  checked: number;
  /** Pages whose text was empty (or only whitespace). */
  empty: number;
  findings: PlanCopyFinding[];
}

/** Upgrade and plan wording, per language. Written against the product's own sentences (`upgrade.proCard.cta`, `upgrade.pro.title`,
 *  the Event Pass cards). A plan's NAME alone is not here: a club may carry it. */
export const PLAN_WORDS: Record<PlanCopyLocale, RegExp[]> = {
  en: [/\bupgrade\b/i, /\bgo pro\b/i, /\bpro (?:raises|has no limit)\b/i, /\byour plan(?:'s)?\b/i, /\bevent pass\b/i],
  es: [/\bmejora(?:r|s)? (?:a|tu)\b/i, /\bpasar a pro\b/i, /\bhazte pro\b/i, /\btu plan\b/i, /\bevent pass\b/i, /\bcon pro\b/i],
  fr: [/\bam[ée]liorer\b/i, /\bpasser à pro\b/i, /\bavec pro\b/i, /\bvotre formule\b/i, /\bevent pass\b/i],
  nl: [/\bupgrad(?:e|en)\b/i, /\bneem pro\b/i, /\bword pro\b/i, /\bje abonnement\b/i, /\bmet pro\b/i, /\bevent pass\b/i],
};

const LOCALES = Object.keys(PLAN_WORDS) as PlanCopyLocale[];

/** Text as a reader sees it: every kind of space is one space, the case is folded. */
function plain(text: string): string {
  return text.replace(/[\s  ]+/g, " ").trim().toLowerCase();
}

/** The fixed words of every `planCap.*` sentence in one language's dictionary: each sentence split at its `{placeholders}`, trimmed of
 *  punctuation, and only the pieces long enough to be a phrase (12 characters) kept, so no ordinary word can match. */
export function planCapFragments(messages: Record<string, string>): string[] {
  const out = new Set<string>();
  for (const [key, message] of Object.entries(messages)) {
    if (!key.startsWith("planCap.")) continue;
    for (const piece of message.split(/\{[a-zA-Z]+\}/)) {
      const fragment = plain(piece).replace(/^[\s.,:;·-]+|[\s.,:;·-]+$/g, "");
      if (fragment.length >= 12) out.add(fragment);
    }
  }
  return [...out];
}

/** Read each page's text and report what was found and how much was read. `fragments` are the organiser's plan-cap phrases per
 *  language (`planCapFragments`); a language with none is scanned by `PLAN_WORDS` alone. A page is read against its own language's
 *  patterns and fragments, and against English's too (an untranslated string leaks in English). */
export function scanPlayerCopy(pages: readonly PlayerPage[], opts: { fragments?: Partial<Record<string, string[]>> } = {}): PlayerCopyScan {
  const scan: PlayerCopyScan = { checked: 0, empty: 0, findings: [] };
  for (const page of pages) {
    scan.checked++;
    const text = plain(page.text);
    if (text === "") {
      scan.empty++;
      continue;
    }
    const own = (LOCALES as string[]).includes(page.locale) ? (page.locale as PlanCopyLocale) : "en";
    const languages: PlanCopyLocale[] = own === "en" ? ["en"] : [own, "en"];
    for (const language of languages) {
      for (const pattern of PLAN_WORDS[language]) {
        const hit = pattern.exec(page.text.replace(/[\s  ]+/g, " "));
        if (hit) scan.findings.push({ where: page.where, locale: page.locale, match: hit[0] });
      }
      for (const fragment of opts.fragments?.[language] ?? []) {
        if (text.includes(fragment)) scan.findings.push({ where: page.where, locale: page.locale, match: fragment });
      }
    }
  }
  return scan;
}

/** Throw unless the sweep read at least `minPages` pages, none empty, with no finding. Zero checked is a failure, not a pass. */
export function assertPlayerCopyClean(scan: PlayerCopyScan, minPages: number): void {
  if (scan.checked < minPages) throw new Error(`player copy sweep: checked ${scan.checked} pages, expected at least ${minPages}`);
  if (scan.empty > 0) throw new Error(`player copy sweep: ${scan.empty} of ${scan.checked} pages were empty`);
  if (scan.findings.length > 0) {
    const named = scan.findings.map((f) => `${f.where} [${f.locale}] "${f.match}"`).join("; ");
    throw new Error(`player copy sweep: plan wording on a player's page: ${named}`);
  }
}
