// The campaign tags (utm_*) a visitor arrived with, kept so the /start setup can say which campaign it came from. Two halves:
// `cleanUtm` is the one rule for what a tag may be (the browser and the start route's schema both use it), and `noteUtm` /
// `syncUtm` are the browser's memory of them. Imports only the consent rules, so either runtime can use it.
//
// PostHog's own copy cannot serve: it writes a campaign, first touch included, off the page its first allowed event is sent
// from, so a visitor who accepts on a later page has lost the landing page's; and it has none at all without a project key.
import { analyticsConsented, needsConsentPrompt } from "@/lib/consent";

/** PostHog's own property names, so both funnel events break down by campaign as its page views do. */
export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
export type UtmTags = Partial<Record<(typeof UTM_KEYS)[number], string>>;

const MAX_LENGTH = 100;
/** Control and invisible characters, and halves of a character: Postgres refuses a NUL or a lone surrogate inside JSON, so
 *  one left in would fail the whole setup. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}]/gu;
/** Something on both sides of an @, which a link encoded twice still spells %40. */
const EMAIL_LIKE = /[^\s@](?:@|%(?:25)*40)[^\s@]/i;

function cleanTag(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.replace(UNSAFE, "").trim();
  // Looked for before the cut, which could hide half of an address.
  if (EMAIL_LIKE.test(value)) return undefined;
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
 *  stored for the session. No choice yet: held in memory, none to send. Declined or withdrawn: dropped, the stored copy too
 *  (another tab's copy goes at its own next page or send). */
export function syncUtm(): UtmTags | undefined {
  try {
    if (analyticsConsented()) {
      held = stored() ?? held;
      if (held) sessionStorage.setItem(STORE_KEY, JSON.stringify(held));
      return held;
    }
    if (!needsConsentPrompt()) {
      held = undefined;
      sessionStorage.removeItem(STORE_KEY);
    }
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
