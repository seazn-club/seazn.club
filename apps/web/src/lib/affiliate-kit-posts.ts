// The copy-ready posts on the affiliate kit (/<lang>/affiliates/kit): how a pasted referral link is checked, how it fills the posts,
// which [BRACKET] blanks a post still leaves to the affiliate, and the "open in my email app" link. Pure and isomorphic: the kit's
// client islands call these, and a unit test drives them without a browser (apps/web vitest has no DOM).
//
// The link never leaves the browser. Nothing here reads or sends the network; the island keeps it in localStorage only.

/** The longest link we accept. Far beyond any real partner link, and keeps a pasted novel out of localStorage and the posts. */
export const LINK_MAX_LENGTH = 2048;

export type LinkCheck = { ok: true; value: string } | { ok: false };

/**
 * A pasted link, made safe to put in a post. Empty is fine (it clears the link). Anything with a space in it is refused, a bare
 * `domain.tld/path` gets `https://`, and only http(s) addresses with a dotted host are accepted: no `javascript:`, no `data:`, no `mailto:`.
 * Returns the address as the URL parser writes it, so the posts carry one canonical spelling.
 */
export function normaliseLink(raw: string): LinkCheck {
  let value = String(raw ?? "").trim();
  if (value === "") return { ok: true, value: "" };
  if (value.length > LINK_MAX_LENGTH || /\s/.test(value)) return { ok: false };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value) && /^[^/]+\.[^/]+/.test(value)) value = `https://${value}`;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false };
    if (!url.hostname || !url.hostname.includes(".")) return { ok: false };
    return { ok: true, value: url.href };
  } catch {
    return { ok: false };
  }
}

/** `text` with every occurrence of `token` replaced by `link`, or untouched while no link is set. */
export function fillLink(text: string, token: string, link: string): string {
  return link ? text.split(token).join(link) : text;
}

/**
 * The [BRACKET] blanks a template leaves for the affiliate to fill in, each once, in order of appearance. The link token is not one of
 * them (the affiliate fills it by pasting the link at the top of the page). Read from the TEMPLATE, never from the filled text, so a
 * pasted link that happens to contain brackets is not reported as a blank. A blank is capitals and spaces, and `\p{Lu}` keeps the
 * accented capitals of es/fr/nl ("[NOM DU CLUB]") inside it.
 */
export function blanksIn(template: string, token: string): string[] {
  const found = template.split(token).join("").match(/\[\p{Lu}[\p{Lu} ]+\]/gu) ?? [];
  return found.filter((blank, i, all) => all.indexOf(blank) === i);
}

/** What the "Copy email" button puts on the clipboard: the subject on its own labelled line, then the body. */
export function emailClipboardText(subjectLabel: string, subject: string, body: string): string {
  return `${subjectLabel}: ${subject}\n\n${body}`;
}

/** The `mailto:` address that opens the email in the affiliate's mail app, with the subject and body encoded. */
export function mailtoHref(subject: string, body: string): string {
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
