// The contact page's shared facts (Task 6b, owner 2026-11-22): the ONE place its path and topic keys live, so a rename of the
// page is one edit here. Client-safe: imports zod, the locale list and the origin reader only, never a server module. Read by the page, the form
// island, POST /api/contact, the proxy's unprefixed-marketing rewrite and every "Contact us" link in the product.
import { z } from "zod";
import { LOCALES } from "@/lib/i18n-constants";
import { siteSupportEmail } from "@/lib/site-origin";

/** The page's path. Unprefixed, like /pricing: the proxy rewrites it to /<locale>/contact. */
export const CONTACT_PATH = "/contact";

/** The contact inbox (owner 2026-11-22: support@, never hello@). The server mails every message here (`CONTACT_INBOX`,
 *  server/usecases/contact.ts, is this value); the page's "Prefer email?" line is the one `mailto:` that names it. */
export const CONTACT_EMAIL = siteSupportEmail();

/** What a visitor can write to us about, in the order the cards show them. Append; a removed key would 404 old links' preselect
 *  into "no topic" (harmless, but the links would read wrong). */
export const CONTACT_TOPICS = ["more-orgs", "billing", "help", "other"] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

/** `?topic=` as the page reads it: one of the four keys, exactly; anything else (unknown, empty, repeated, absent) is no topic. */
export function parseContactTopic(raw: string | string[] | undefined): ContactTopic | null {
  if (typeof raw !== "string") return null;
  return (CONTACT_TOPICS as readonly string[]).includes(raw) ? (raw as ContactTopic) : null;
}

/** The link every "Contact us" in the product uses: the page with that topic's card already chosen. */
export function contactHref(topic: ContactTopic): string {
  return `${CONTACT_PATH}?topic=${topic}`;
}

export const CONTACT_NAME_MAX = 120;
export const CONTACT_EMAIL_MAX = 120;
export const CONTACT_ORG_MAX = 120;
export const CONTACT_MESSAGE_MAX = 5000;

// Control characters (Unicode Cc: C0, DEL and C1), NUL among them, are refused in the name, the organisation and the message (the
// email's format refuses them already): Postgres cannot store a NUL in a
// text column at all (the insert throws, which was a 500 for a stray byte), and a control in a name lands in the inbox mail. A
// message keeps its tab, line feed and carriage return, which are text there. The form strips them first (`withoutControlChars`), so
// only a body that skipped the form is refused for one.
/** No control character at all. */
const NO_CONTROLS = /^\P{Cc}*$/u;
/** No control character but a tab, a line feed or a carriage return. */
const NO_CONTROLS_BUT_LINES = /^(?:\P{Cc}|[\t\n\r])*$/u;

/** `value` without its control characters (all of them, or all but tab, LF and CR with `lines`): what the form sends. */
export function withoutControlChars(value: string, opts: { lines?: boolean } = {}): string {
  return opts.lines ? value.replace(/(?![\t\n\r])\p{Cc}/gu, "") : value.replace(/\p{Cc}/gu, "");
}

/**
 * One contact message, as the form sends it and the route accepts it. `.strict()`: a body cannot carry the account or organisation
 * it is "from" (the route takes those from the session, never from the body). An empty organisation is no organisation. A locale
 * that names no shipped language is dropped rather than refused (the funnel route's rule): it only picks the ack mail's language.
 */
export const contactRequestSchema = z
  .object({
    topic: z.enum(CONTACT_TOPICS),
    name: z.string().trim().min(1).max(CONTACT_NAME_MAX).regex(NO_CONTROLS),
    email: z.string().trim().email().max(CONTACT_EMAIL_MAX),
    orgName: z
      .string()
      .trim()
      .max(CONTACT_ORG_MAX)
      .regex(NO_CONTROLS)
      .optional()
      .transform((v) => (v === "" ? undefined : v)),
    message: z.string().trim().min(1).max(CONTACT_MESSAGE_MAX).regex(NO_CONTROLS_BUT_LINES),
    locale: z.enum(LOCALES).optional().catch(undefined),
  })
  .strict();

export type ContactRequest = z.infer<typeof contactRequestSchema>;
