// Billing help quotes the product word for word: the panel says "…", the page shows **…**. A quote is a promise that the
// reader will see those exact words. When a UI string is reworded or removed, the page goes on quoting the old one and no
// other test notices: add-an-organisation.md was found still quoting a bill-full sentence the
// dictionaries had already dropped, and add-ons.md quoted the non-payer's refusal for a control that had been removed.
//
// This reads every quote in content/help/billing/*.md and requires each one to be something a billing surface says.
//
// WHAT COUNTS AS A QUOTE: text in double quotes in the page body, and bold text right after "says", "sees", "reads", "shows",
// "offers" or "asks" (the house forms for on-screen words). Image and link titles are captions, not quotes, and are skipped.
//
// WHERE IT MUST BE FOUND: the dictionary namespaces the billing surfaces render from (SURFACES below): the billing screens'
// keys in ui.json, the SUBJECT lines in emails.json (a page quotes an email by its subject), and public.json's layout (the
// "Powered by" footer). A string anywhere else (an email's body, a marketing page, a scoring screen) vouches for nothing.
//
// WHEN A QUOTE IS FOUND: it is a whole phrase of one value, starting and ending at a word boundary ("charged now" in "… charged
// now", but not "Add-on" in "Add-ons"); or it is a whole sentence or run of sentences of one value with each {placeholder}
// filled ("How should Oakridge Hockey leave this bill?" is `billing.group.detach.mode.question` with {org} filled). A
// `{{plan:…}}` token in a quote stands for the number the page renders there. A filled placeholder is at most 40 characters,
// and a value's own words must make up at least half the quote and at least eight characters, white space aside ("Powered by
// {brand}" vouches for "Powered by Seazn Sports"), or a value such as "{link}" would match almost any sentence.
//
// RENDERED, NOT WRITTEN: a quote may read as the screen draws a value rather than as the dictionary spells it. Each such quote
// is listed in RENDERED with its key, the render and where the render happens, and each entry must still be quoted somewhere.
//
// PER PAGE: every page whose body carries a double quote or a verb-and-bold quote yields at least one checked quote, so a page
// whose quotes all drift into a form this test does not read is a failure, not a silent zero. Counts are logged per page.
//
// NOT CAUGHT: a UI label in bold with none of the verbs (**Create & add to this bill**); a quote on a page outside billing; a
// short fragment found in another value of the same namespaces ("no extra charge" is in three billing strings); a dead key that
// no screen renders any more; and the wrong surface inside those namespaces (a dialog's sentence quoted as the panel's).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DICT_EN = fileURLToPath(new URL("../../dictionaries/en/", import.meta.url));
const BILLING_HELP = fileURLToPath(new URL("../../../content/help/billing/", import.meta.url));

/** The namespaces the billing surfaces render from: one entry per dictionary file, with the keys of it that count. */
const UI_PREFIXES = [
  "billing.", // Plan & Billing, the bill panel, its dialogs, usage, invoices
  "orgNew.", // Create an organisation: the Billing choice
  "upgrade.", // a competition's upgrade page (Event Pass)
  "pass.", // Event Pass chips and banners
  "settings.credits.", // Settings → Credits
  "credits.pass.", // an Event Pass's credits, on both sides of Settings → Credits
  "stream.", // going live without a Seazn credit
  "chip.", // the Read-only chip on a frozen competition
  "confirm.downgrade.", // the downgrade confirmation
  "discount.", // the sale: the chip, the struck price's screen-reader line, the Pro first-payment lines
] as const;
const SURFACES: { file: string; counts: (key: string) => boolean }[] = [
  { file: "ui.json", counts: (key) => UI_PREFIXES.some((prefix) => key.startsWith(prefix)) },
  { file: "emails.json", counts: (key) => key.endsWith(".subject") },
  { file: "public.json", counts: (key) => key.startsWith("layout.") },
];

/** The English `ui.json`, for a render that reads a SECOND value (a usage bar is its label and its "N of M"). */
const EN_UI = JSON.parse(readFileSync(join(DICT_EN, "ui.json"), "utf8")) as Record<string, string>;

/** Quotes that read as the screen draws a value. `render` turns the dictionary value into what the reader sees. */
const RENDERED: { quote: string; key: string; render: (value: string) => string; where: string }[] = [
  {
    quote: "Past Due",
    key: "ui.json:billing.status.past_due",
    render: (value) => value.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toUpperCase()),
    where: "the status badge is `.badge`, which globals.css sets to `capitalize`",
  },
  {
    quote: "Active competitions 2 of 0",
    key: "ui.json:billing.usage.competitions",
    render: (value) => `${value} ${EN_UI["billing.usage.of"]!.replace("{current}", "2").replace("{limit}", "0")}`,
    where: "components/billing-usage-bars.tsx puts `billing.usage.of` (current of limit) after the label (2 and a plan token in the example)",
  },
  {
    quote: "Powered by Seazn Sports",
    key: "public.json:layout.poweredBy",
    render: (value) => value.replace("{brand}", "Seazn Sports"),
    where: "app/(public)/live/[orgSlug]/layout.tsx draws the brand name where the template has {brand}",
  },
];

/** Curly quotes and apostrophes and no-break spaces read the same in a page and in a dictionary. */
function normalise(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/ /g, " ");
}

type Said = { values: string[]; byKey: Map<string, string> };

/** Every string value the billing surfaces render from (SURFACES), normalised, and each by `file:key`. */
function billingValues(): Said {
  const byKey = new Map<string, string>();
  for (const { file, counts } of SURFACES) {
    const parsed = JSON.parse(readFileSync(join(DICT_EN, file), "utf8")) as Record<string, unknown>;
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" && counts(key)) byKey.set(`${file}:${key}`, normalise(value));
    }
  }
  return { values: [...byKey.values()], byKey };
}

/** The page body as a reader meets it: no front matter, no code spans, and no image or link titles (captions). */
function body(markdown: string): string {
  return normalise(markdown)
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/`[^`\n]*`/g, "")
    .replace(/(\]\([^)\s]*)\s+"[^"]*"\)/g, "$1)");
}

const VERB_BOLD = /\b(?:says|sees|reads|shows|offers|asks)\s+\*\*([^*\n]+)\*\*/g;

/** Every quote on a page, as the reader sees it: a `{{plan:…}}` token stands for a number, emphasis is dropped. */
export function quotesIn(markdown: string): string[] {
  const text = body(markdown);
  const quoted = [...text.matchAll(/"([^"\n]+)"/g)].map((m) => m[1]!);
  const said = [...text.matchAll(VERB_BOLD)].map((m) => m[1]!);
  return [...quoted, ...said].map((q) =>
    q
      .replace(/\{\{plan:[^}]*\}\}/g, "0")
      .replace(/\*\*/g, "")
      .trim(),
  );
}

/** Does the page body carry quote marks or a verb-and-bold quote at all? Looser than `quotesIn`, on purpose. */
function looksQuoted(markdown: string): boolean {
  const text = body(markdown);
  return (text.match(/"/g) ?? []).length >= 2 || /\b(?:says|sees|reads|shows|offers|asks)\s+\*\*/.test(text);
}

const PLACEHOLDER = /\{[A-Za-z0-9_.]+\}/g;
const HAS_PLACEHOLDER = /\{[A-Za-z0-9_.]+\}/;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every contiguous run of whole sentences in a value: a page may quote one sentence of a longer string. */
function sentenceRuns(value: string): string[] {
  const sentences = value.split(/(?<=[.!?])\s+/);
  const runs: string[] = [];
  for (let i = 0; i < sentences.length; i += 1) {
    for (let j = i + 1; j <= sentences.length; j += 1) runs.push(sentences.slice(i, j).join(" "));
  }
  return runs;
}

/** Characters that are not white space: the measure of how much of a quote a value's own words account for. */
const nonSpace = (s: string) => s.replace(/\s+/g, "").length;

type Template = { pattern: RegExp; literal: number };

/** Each sentence run of each value that HAS a placeholder, as a whole-match pattern with its own word count. */
function templates(values: string[]): Template[] {
  const out: Template[] = [];
  for (const value of values) {
    if (!HAS_PLACEHOLDER.test(value)) continue;
    for (const run of sentenceRuns(value)) {
      const parts = run.split(PLACEHOLDER);
      if (parts.length === 1) continue;
      out.push({
        pattern: new RegExp(`^${parts.map(escape).join(".{1,40}?")}$`),
        literal: nonSpace(parts.join("")),
      });
    }
  }
  return out;
}

/** Is the quote a whole phrase of the value: no letter or digit right before it or right after it? */
function wholePhraseOf(quote: string, value: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(quote)}(?![\\p{L}\\p{N}])`, "u").test(value);
}

/** Is this quote something a billing surface says? See the header for the ways a quote is found. */
export function quoteFound(quote: string, said: Said, filled: Template[] = templates(said.values)): boolean {
  const rendered = RENDERED.find((r) => r.quote === quote);
  if (rendered) {
    const value = said.byKey.get(rendered.key);
    return value !== undefined && rendered.render(value) === quote;
  }
  if (said.values.some((v) => wholePhraseOf(quote, v))) return true;
  return filled.some((t) => t.literal >= 8 && t.literal >= 0.5 * nonSpace(quote) && t.pattern.test(quote));
}

describe("billing help quotes only what the product says", () => {
  const said = billingValues();
  const filled = templates(said.values);
  const pages = readdirSync(BILLING_HELP).filter((f) => f.endsWith(".md")).sort();

  it("finds every quote on every billing page in the billing surfaces' dictionaries", () => {
    const stale: string[] = [];
    const silent: string[] = [];
    const perPage: string[] = [];
    const renderedUsed = new Set<string>();
    let checked = 0;
    let quotedPages = 0;
    for (const page of pages) {
      const markdown = readFileSync(join(BILLING_HELP, page), "utf8");
      const quotes = quotesIn(markdown);
      perPage.push(`${page}: ${quotes.length}`);
      // PER PAGE: a page that carries quotes yields at least one, or its quotes moved into a form this test cannot read.
      if (looksQuoted(markdown)) {
        quotedPages += 1;
        if (quotes.length === 0) silent.push(page);
      }
      for (const quote of quotes) {
        checked += 1;
        if (RENDERED.some((r) => r.quote === quote)) renderedUsed.add(quote);
        if (!quoteFound(quote, said, filled)) stale.push(`${page}: "${quote}"`);
      }
    }
    console.log(
      `billing help UI quotes checked: ${checked} across ${pages.length} pages, ${quotedPages} of them quoting (${perPage.join(", ")})`,
    );
    // ANTI-VACUITY: a page set, a namespace list or an extraction that drifted to nothing would pass every quote by checking none.
    expect(pages.length, "no billing help pages were read").toBeGreaterThan(5);
    expect(quotedPages, "no billing page carries a quote").toBeGreaterThan(5);
    expect(said.values.length, "the billing namespaces read as empty").toBeGreaterThan(500);
    for (const { file } of SURFACES) {
      expect([...said.byKey.keys()].some((k) => k.startsWith(`${file}:`)), `no value of ${file} counts: a namespace moved`).toBe(true);
    }
    expect(silent, "a page has quotes, but none in a form this test reads").toEqual([]);
    expect(checked, "no quote was checked at all").toBeGreaterThan(0);
    expect(
      RENDERED.map((r) => r.quote).filter((q) => !renderedUsed.has(q)),
      "a RENDERED exemption is quoted by no page any more: delete it",
    ).toEqual([]);
    expect(stale, "a help page quotes words the product no longer says: re-read the screen and quote it again").toEqual([]);
  });

  it("refuses dropped strings, other surfaces' strings and part words, and accepts what the billing surfaces say", () => {
    for (const refused of [
      // Gone from the dictionaries: `addOns.guestNotice` went with the payer's own control; the bill-full sentence was
      // reworded when places became staff-only.
      "Only the person who pays for this billing group can buy add-ons.",
      "This plan covers 0 organisations, and they are all in use. Buy an extra organisation from Settings → Add-ons — it's billed monthly on top of your current bill.",
      // An email BODY, not a subject: true in the payer's email, never on a billing screen.
      "There is no change to what you pay this period.",
      // Part of a word: the screens say "Add-ons", never "Add-on".
      "Add-on",
      // A value that is mostly placeholder ("{link}", "{field} of {entrants}") vouches for nothing.
      "The organiser keeps every invoice from the year before.",
    ]) {
      expect(quoteFound(refused, said, filled), refused).toBe(false);
    }
    // KNOWN-POSITIVES on the same matcher: a placeholder filled with a name, a token standing for a number, a fragment at word
    // boundaries, an email subject, and a quote as the screen renders it.
    for (const accepted of [
      "How should Oakridge Hockey leave this bill?",
      "This plan covers 0 organisations, and they are all in use.",
      "no extra charge",
      "Oakridge Hockey was moved off a shared bill",
      "Past Due",
    ]) {
      expect(quoteFound(accepted, said, filled), accepted).toBe(true);
    }
    // The render is checked against its key: the dictionary's own spelling is not the quote, and a wrong render is refused.
    expect(said.byKey.get("ui.json:billing.status.past_due")).toBe("past due");
    expect(quoteFound("PAST DUE", said, filled)).toBe(false);
  });

  it("reads double quotes and verb-and-bold quotes, and skips captions and front matter", () => {
    const fixture = [
      "---",
      'title: "Not a quote"',
      "---",
      "",
      'The panel says "Paid slots free until renewal: 1." and the page says **Full**.',
      '![Alt text](/help/x.webp "A caption, not a quote")',
      'See [a link](/help/billing/plans "Also a caption").',
      "An owner sees **Only the person who pays**, but **Bold alone** is a label.",
      "The dialog shows **Shown**, the form offers **Offered** and the panel asks **Asked?**",
      "Pay {{plan:orgs.max_owned:pro}} times: \"Covers {{plan:orgs.max_owned:pro}} organisations\".",
    ].join("\n");
    expect(quotesIn(fixture)).toEqual([
      "Paid slots free until renewal: 1.",
      "Covers 0 organisations",
      "Full",
      "Only the person who pays",
      "Shown",
      "Offered",
      "Asked?",
    ]);
    // The per-page detector: quote marks or a verb and bold count, a caption or a bold label alone does not.
    expect(looksQuoted(fixture)).toBe(true);
    expect(looksQuoted('---\ntitle: "x"\n---\n![a](/b.webp "caption") and **Bold alone**.')).toBe(false);
  });
});
