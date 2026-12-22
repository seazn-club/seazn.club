// The campaign tags (utm_*) a visitor arrived with, kept so the /start setup can say which campaign it came from. Two halves:
// `cleanUtm` is the one rule for what a tag may be (the browser and the start route's schema both use it, and PostHog's scrubber
// takes its email half: lib/scrub-score-url.ts), and `noteUtm` / `syncUtm` are the browser's memory of them. Imports only the
// consent rules, so either runtime can use it.
//
// PostHog's own copy cannot serve: it writes a campaign, first touch included, off the page its first allowed event is sent
// from, so a visitor who accepts on a later page has lost the landing page's; and it has none at all without a project key.
import { analyticsConsented, needsConsentPrompt } from "./consent";

/** PostHog's own property names, so both funnel events break down by campaign as its page views do. */
export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
export type UtmTags = Partial<Record<(typeof UTM_KEYS)[number], string>>;

const MAX_LENGTH = 100;
/** Control and invisible characters, and halves of a character: Postgres refuses a NUL or a lone surrogate inside JSON, so
 *  one left in would fail the whole setup. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}]/gu;
/** An @ as mail tools and links encoded twice spell it: `%40`, `%2540`, `&#64;`, `=40` (and `price=400` is a price). */
const ENCODED_AT = /%(?:25)*40|(?:&#0*64|=40)(?!\d);?/g;
/** Something on both sides of an @, spaces and a repeated @ allowed between: a tag that breaks this is lost, an address kept is
 *  worse. A handle on its own (`@seazn`) has nothing before it. */
const EMAIL_LIKE = /[^\s@]\s*@[\s@]*[^\s@]/;

/** One text form for every spelling: NFKC turns a full-width sign or letter into the plain one. */
const plainText = (raw: string) => raw.replace(UNSAFE, "").normalize("NFKC").trim();

/** Whether a campaign value looks like an email address, which no tag may carry. */
export function isEmailLike(raw: string): boolean {
  return EMAIL_LIKE.test(plainText(raw).replace(ENCODED_AT, "@"));
}

function cleanTag(raw: unknown): string | undefined {
  // Looked for before the cut, which could hide half of an address.
  if (typeof raw !== "string" || isEmailLike(raw)) return undefined;
  const value = plainText(raw);
  return Array.from(value).slice(0, MAX_LENGTH).join("").trimEnd() || undefined;
}

/** The tags worth keeping out of `raw`, or undefined when there are none. Untrusted input: anything bad is dropped, never
 *  refused, so no link can block a signup. */
export function cleanUtm(raw: unknown): UtmTags | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const tags: UtmTags = {};
  for (const key of UTM_KEYS) {
    const value = cleanTag((raw as Record<string, unknown>)[key]);
    if (value !== undefined) tags[key] = value;
  }
  return Object.keys(tags).length > 0 ? tags : undefined;
}

/** A query or fragment pair: its separator, its name and its value, which ends where an address inside other text does. */
const PAIR = /([?&#])([^?&#=\s"'<>]+)=([^&#\s"'<>]*)/g;
/** An address inside an address (`/login?next=…`) is read too, as deep as a link of ours ever nests one. */
const MAX_NESTING = 3;
/** Never throws, whatever the link holds: a broken escape stays as it is. */
const decoded = (value: string) => new URLSearchParams(`v=${value}`).get("v") ?? "";

/** The same text with every campaign value that looks like an email address, in any address it holds, as `[email]`. */
export function maskEmailTags(text: string, depth = MAX_NESTING): string {
  if (depth === 0 || !/utm_/i.test(text)) return text;
  return text.replace(PAIR, (pair, mark: string, name: string, value: string) => {
    const plain = decoded(value);
    if (/\butm_/i.test(decoded(name))) return isEmailLike(plain) ? `${mark}${name}=[email]` : pair;
    const inner = maskEmailTags(plain, depth - 1);
    return inner === plain ? pair : `${mark}${name}=${encodeURIComponent(inner)}`;
  });
}

// ---- the browser's memory --------------------------------------------------------------------------------------------
/** sessionStorage: the tags belong to this visit, not to the browser. */
const STORE_KEY = "seazn_utm";
/** This page load's copy: the only one there is until the visitor accepts. */
let held: UtmTags | undefined;

function stored(): UtmTags | undefined {
  try {
    return cleanUtm(JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "null"));
  } catch {
    return undefined;
  }
}

function tagsIn(address: string | undefined): UtmTags | undefined {
  try {
    const query = new URL(address ?? location.href, location.href).searchParams;
    return cleanUtm(Object.fromEntries(UTM_KEYS.map((key) => [key, query.get(key)])));
  } catch {
    return undefined;
  }
}

/** Bring the tags in line with the visitor's cookie choice as it stands now, and answer the ones that may be sent. Accepted:
 *  stored for the session. No choice yet, or one made under an older policy: held in memory only, none to send. Declined or
 *  withdrawn: dropped. Runs at every page, choice and send, and when another tab changes the choice (instrumentation-client). */
export function syncUtm(): UtmTags | undefined {
  try {
    if (analyticsConsented()) {
      held = stored() ?? held;
      if (held) sessionStorage.setItem(STORE_KEY, JSON.stringify(held));
      return held;
    }
    held = needsConsentPrompt() ? (stored() ?? held) : undefined;
    sessionStorage.removeItem(STORE_KEY);
    return undefined;
  } catch {
    // Storage refused: what is in memory still follows the choice.
    return analyticsConsented() ? held : undefined;
  }
}

/** A page was opened, by a load or by a link inside the site: the first one with tags is the session's. */
export function noteUtm(address?: string): void {
  syncUtm(); // an earlier page's tags, stored by this tab, come first
  if (held || (!analyticsConsented() && !needsConsentPrompt())) return;
  held = tagsIn(address);
  syncUtm();
}
