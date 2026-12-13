// No money figure and no match length is TYPED into copy a person reads (plan-limits F5, part 3; fix round 1 widened the money matcher).
//
// A price, a pack size and the length a credit's match may run each have one authority: the Stripe seed (`stripe-plans.json`), `STREAM_CREDIT_PACKS`
// and the relay's `MAX_DURATION_MINUTES`. Surfaces that quote them read them (a help `{{price:…}}` token, a dictionary placeholder filled at render,
// a page that formats the seed). A figure TYPED into prose is a second copy, and a second copy is what drifts: the pricing meta description still
// said "$11.99" after the pass moved, and two articles kept a typed "3 hours" after the cap became a constant.
//
// The money needles are built from today's config, never typed here: every amount any Stripe price in the seed carries (passes, AI packs,
// the Pro plan monthly and annual with their tiers, the seat add-on, the organisation add-ons) and every match-credit pack, in each currency it is sold
// in. An amount is matched the way PEOPLE type a price, not the way one locale's `Intl` prints it: the digits with a decimal point or comma (a whole
// amount may carry `.00`/`,00`), next to a marker of THAT currency on either side — a symbol (`$`, `£`, `€`, `₹`), an ISO code (`USD`), a regional form
// (`US$`, `$US`, `£GB`), or an HTML entity (`&pound;`) — with an ordinary, non-breaking or narrow space between. It applies to every file whatever its locale
// (es `8,99 £`, fr `11,99 $`, nl `€9,99`). A longer number is never a hit (`$150`, `$15.005`, `£3.50` are not `$15`, `£3`). The pack-size line the product page
// prints ("1 · 5 · 20") and the cap's length ("3 hours") are plain-text needles. The "{n} credit per match" needles are not here: that sweep is D1's to extend.
//
// Scanned, each family by its own collector: the four dictionaries, `content/help`, `content/blog`, `app/[lang]/(marketing)/**`, the email templates and the
// Stripe descriptions. The sweep prints `needles=N files=M hits=0`; zero needles or zero files fails, and so does an exemption that matches nothing.
//
// Not a removal guard: it is a positive single-source rule. Each family's collector is also driven against a temporary tree with a needle planted in it, so
// a collector that walked the wrong directory, or read the wrong field, fails here rather than reporting a clean sweep over nothing.
// Sport: not applicable (billing and streaming copy, not a sport rule).
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import stripePlans from "@/config/stripe-plans.json";
import { formatMinor, type Currency } from "@/lib/currency";
import { LOCALES } from "@/lib/i18n-constants";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { MAX_DURATION_MINUTES } from "@/server/relay/config";

const ROOT = join(__dirname, "../../..");

// ── Text folding ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Currency spaces differ by locale (no-break, narrow no-break, thin) and copy may write an HTML entity for a currency sign; both are folded to the plain
 *  character before matching, so a needle is written once. */
const SPACES = /[\u00a0\u202f\u2009]|&nbsp;|&#160;|&#xa0;|&thinsp;|&#8239;/gi;
const ENTITY_SIGNS: [RegExp, string][] = [
  [/&pound;|&#163;|&#xa3;/gi, "£"],
  [/&euro;|&#8364;|&#x20ac;/gi, "€"],
  [/&dollar;|&#36;|&#x24;/gi, "$"],
  [/&#8377;|&#x20b9;/gi, "₹"],
];
const fold = (s: string): string => ENTITY_SIGNS.reduce((t, [re, to]) => t.replace(re, to), s.replace(SPACES, " "));
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ── Needles ──────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Needle {
  /** Readable, for the failure message: the figure as English formats it, or the plain-text needle itself. */
  text: string;
  /** Where the figure comes from: the price lookup keys or pack that carry it. */
  source: string;
  /** What the sweep tests copy against. */
  re: RegExp;
  /** Money needles only. */
  currency?: string;
  minor?: number;
}

/** How a price is marked in copy, per currency: symbols, ISO codes and the regional forms. Longest first, so `US$` is taken before `$`. */
const MARKERS: Record<string, string[]> = {
  gbp: ["£GB", "GB£", "£", "GBP"],
  eur: ["€", "EUR"],
  usd: ["US$", "$US", "$", "USD"],
  inr: ["₹", "INR", "Rs."],
};
/** A letters-only marker is a word: `USD` is not the middle of `MUSDA`. A sign is taken as it stands. */
const markerPattern = (marker: string): string =>
  /^[A-Za-z.]+$/.test(marker) ? `(?<![A-Za-z])${escape(marker)}(?![A-Za-z])` : escape(marker);

/** Digit-group separators between thousands: en comma, es/nl dot, fr and others a (folded) space, and the apostrophe. */
const GROUP_SEP = "[,. ']";

/** The amount, as typed: whole digits with optional thousands separators, then `[.,]cc` for a fractional amount, or an optional `[.,]0`/`[.,]00` for a whole
 *  one. It is a WHOLE figure: not the tail of a longer number (`3.99`'s `99`), not followed by another digit (`$150`, `$15.005`) or by a further decimal (`£3.50`). */
function amountPattern(minor: number): string {
  const whole = String(Math.trunc(minor / 100));
  const cents = minor % 100;
  const groups: string[] = [];
  for (let end = whole.length; end > 0; end -= 3) groups.unshift(whole.slice(Math.max(0, end - 3), end));
  const digits = groups.join(`${GROUP_SEP}?`);
  const fraction = cents === 0 ? "(?:[.,]0{1,2})?" : cents % 10 === 0 ? `[.,]${cents / 10}0?` : `[.,]${String(cents).padStart(2, "0")}`;
  return `(?<!\\d)(?<!\\d[.,])${digits}${fraction}(?!\\d)(?![.,]\\d)`;
}

/** An amount in a currency, next to one of that currency's markers on EITHER side, with up to two (folded) spaces between. */
function moneyRegExp(minor: number, currency: string): RegExp {
  const markers = MARKERS[currency];
  if (!markers) throw new Error(`no markers declared for currency ${currency}: a price in it could be typed without the sweep seeing it`);
  const marker = `(?:${markers.map(markerPattern).join("|")})`;
  const amount = amountPattern(minor);
  return new RegExp(`${marker} {0,2}${amount}|${amount} {0,2}${marker}`);
}

/** A plain-text needle as a WHOLE figure: not inside a longer number ("3 hours" in "13 hours"). */
const plainRegExp = (needle: string): RegExp => new RegExp(`(?<![\\d.,])${escape(fold(needle))}(?!\\d|[.,]\\d)`);

interface Sold {
  label: string;
  currency: string;
  minor: number;
}

/** Every priced object in the seed (anything with a `unit_amount` and `currency_options`: a pass, a pack, a seat, a plan's monthly and annual price and each
 *  of their tiers), labelled by the nearest `lookup_key` or `key`. Read from the seed's own shape, so a new product is a needle with no edit here. */
function pricedIn(node: unknown, label: string, out: Sold[]): void {
  if (Array.isArray(node)) {
    for (const v of node) pricedIn(v, label, out);
    return;
  }
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  const here = typeof o.lookup_key === "string" ? o.lookup_key : typeof o.key === "string" ? o.key : label;
  if (typeof o.unit_amount === "number" && o.currency_options && typeof o.currency_options === "object") {
    out.push({ label: here, currency: stripePlans.currency, minor: o.unit_amount });
    for (const [currency, minor] of Object.entries(o.currency_options)) if (typeof minor === "number") out.push({ label: here, currency, minor });
  }
  for (const [k, v] of Object.entries(o)) if (!k.startsWith("$")) pricedIn(v, here, out);
}

function moneyNeedles(): Needle[] {
  const sold: Sold[] = [];
  pricedIn(stripePlans, "stripe-plans", sold);
  for (const p of STREAM_CREDIT_PACKS) {
    for (const [currency, minor] of [["gbp", p.gbpPence], ...Object.entries(p.options)] as [string, number][]) {
      sold.push({ label: `match-credit pack ${p.size}`, currency, minor });
    }
  }
  const byFigure = new Map<string, { sold: Sold; labels: string[] }>();
  for (const s of sold.filter((x) => x.minor > 0)) {
    const key = `${s.currency}:${s.minor}`;
    const seen = byFigure.get(key);
    if (!seen) byFigure.set(key, { sold: s, labels: [s.label] });
    else if (!seen.labels.includes(s.label)) seen.labels.push(s.label);
  }
  return [...byFigure.values()].map(({ sold: s, labels }) => ({
    text: formatMinor(s.minor, s.currency as Currency, "en"),
    source: `${labels.join(", ")} (${s.currency})`,
    re: moneyRegExp(s.minor, s.currency),
    currency: s.currency,
    minor: s.minor,
  }));
}

/** "hours" in each dictionary locale, and the English number words a writer spells a short length with ("a three-hour match"). Words, not figures. */
const HOURS_WORD: Record<string, string> = { en: "hours", es: "horas", fr: "heures", nl: "uur" };
const NUMBER_WORD = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** The pack sizes as the product page prints them, and the cap's length, in every spelling a page uses for it. */
function lengthNeedles(): Needle[] {
  const hours = MAX_DURATION_MINUTES / 60;
  const spelled = Number.isInteger(hours) ? NUMBER_WORD[hours] : undefined;
  const lengths = [
    ...Object.entries(HOURS_WORD).map(([locale, word]) => ({ text: `${hours} ${word}`, source: `MAX_DURATION_MINUTES in ${locale}` })),
    { text: `${hours}-hour`, source: "MAX_DURATION_MINUTES hyphenated" },
    ...(spelled ? [{ text: `${spelled} hours`, source: "MAX_DURATION_MINUTES spelled" }, { text: `${spelled}-hour`, source: "MAX_DURATION_MINUTES spelled, hyphenated" }] : []),
  ];
  return [{ text: STREAM_CREDIT_PACKS.map((p) => p.size).join(" · "), source: "STREAM_CREDIT_PACKS sizes" }, ...lengths].map((n) => ({
    ...n,
    re: plainRegExp(n.text),
  }));
}

function allNeedles(): Needle[] {
  return [...moneyNeedles(), ...lengthNeedles()];
}

// ── The scan ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type Family = "dictionary" | "help" | "blog" | "marketing" | "email" | "stripe";

interface Unit {
  family: Family;
  file: string;
  /** The dictionary key or the Stripe field the text came from, when there is one. */
  key?: string;
  text: string;
}

function walk(dir: string, keep: (path: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path, keep));
    else if (keep(path)) out.push(path);
  }
  return out;
}

/** Every string value of a JSON document, with the dotted path of its key. */
function stringLeaves(value: unknown, path = ""): { key: string; text: string }[] {
  if (typeof value === "string") return [{ key: path, text: value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => stringLeaves(v, `${path}[${i}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => (k.startsWith("$") ? [] : stringLeaves(v, path ? `${path}.${k}` : k)));
  }
  return [];
}

const isSource = (p: string): boolean => /\.tsx?$/.test(p) && !/(^|\/)__tests__\//.test(p) && !/\.test\.[tj]sx?$/.test(p);
/** A source file that builds something Stripe shows a buyer, and the lines in it that carry the words. */
const STRIPE_CALL = /\b(invoice_data|product_data|statement_descriptor(_suffix)?)\b/;
const STRIPE_TEXT = /\b(description|statement_descriptor(_suffix)?)\s*:\s*[`"']/;

/** One collector per family: the units of text a person can read, found under `root` (the repo's `apps/web`, or a temporary tree). */
function collect(family: Family, root: string): Unit[] {
  const rel = (p: string) => relative(root, p);
  const isTest = (p: string) => /(^|\/)__tests__\//.test(rel(p)) || /\.test\.[tj]sx?$/.test(p);
  switch (family) {
    case "dictionary":
      return walk(join(root, "src/dictionaries"), (p) => p.endsWith(".json")).flatMap((file) =>
        stringLeaves(JSON.parse(readFileSync(file, "utf8"))).map(({ key, text }) => ({ family, file: rel(file), key, text })),
      );
    case "help":
      return walk(join(root, "content/help"), (p) => p.endsWith(".md")).map((file) => ({ family, file: rel(file), text: readFileSync(file, "utf8") }));
    case "blog":
      return walk(join(root, "content/blog"), (p) => p.endsWith(".md")).map((file) => ({ family, file: rel(file), text: readFileSync(file, "utf8") }));
    case "marketing":
      return walk(join(root, "src/app/[lang]/(marketing)"), (p) => /\.tsx?$/.test(p) && !isTest(p)).map((file) => ({
        family,
        file: rel(file),
        text: readFileSync(file, "utf8"),
      }));
    case "email":
      return [
        ...walk(join(root, "src/lib/email-templates"), (p) => /\.(tsx?|html)$/.test(p) && !isTest(p)),
        ...[join(root, "src/lib/email.ts")].filter(existsSync),
      ].map((file) => ({ family, file: rel(file), text: readFileSync(file, "utf8") }));
    case "stripe": {
      // What Stripe shows a buyer (Checkout, the invoice, the receipt), from its two homes. The seed's own `product` name and description (not its `$comment` notes)...
      const file = join(root, "src/config/stripe-plans.json");
      const seed = !existsSync(file)
        ? []
        : stringLeaves(JSON.parse(readFileSync(file, "utf8")))
            .filter(({ key }) => /\.product\.(name|description)$/.test(key))
            .map(({ key, text }) => ({ family, file: rel(file), key, text }));
      // ...and the code that builds a Checkout or invoice (`invoice_data`, `product_data`, a statement descriptor): the lines that set a `description` or descriptor.
      const code = [...walk(join(root, "src/lib"), isSource), ...walk(join(root, "src/server"), isSource)]
        .map((f) => ({ f, lines: readFileSync(f, "utf8").split("\n") }))
        .filter(({ lines }) => lines.some((l) => STRIPE_CALL.test(l)))
        .flatMap(({ f, lines }) =>
          lines.filter((l) => STRIPE_TEXT.test(l)).map((text) => ({ family, file: rel(f), key: "description", text })),
        );
      return [...seed, ...code];
    }
  }
}

const FAMILIES: Family[] = ["dictionary", "help", "blog", "marketing", "email", "stripe"];

interface Hit {
  family: Family;
  file: string;
  key?: string;
  needle: Needle;
}

function scan(units: Unit[], needles: Needle[]): Hit[] {
  const hits: Hit[] = [];
  for (const unit of units) {
    const text = fold(unit.text);
    for (const needle of needles) if (needle.re.test(text)) hits.push({ family: unit.family, file: unit.file, key: unit.key, needle });
  }
  return hits;
}

/** The ONE figure typed into copy on purpose, exempted by the name of its key (so its es, fr and nl forms are covered with the English), with the reason it
 *  cannot read the source. */
interface Exemption {
  family: Family;
  key: string;
  reason: string;
}
const EXEMPT: Exemption[] = [
  {
    family: "dictionary",
    key: "pricing.meta.description",
    reason:
      "the page's <meta name=description>: a static string Next serialises into the HTML head for search results, with no placeholder pass and no matrix in scope at that point; it states the entry price of the pass and the Pro price as the search snippet.",
  },
];

/** Exemptions that excuse nothing: dead weight that could one day excuse a figure nobody meant to allow. */
const deadExemptions = (exempt: readonly Exemption[], exempted: readonly Hit[]): Exemption[] =>
  exempt.filter((e) => !exempted.some((h) => h.family === e.family && h.key === e.key));

const describeHit = (h: Hit) => `${h.family} ${h.file}${h.key ? ` [${h.key}]` : ""}: types ${h.needle.text} (${h.needle.source})`;

/** The whole sweep over a tree: the needles, the text scanned, what was found, what the exemptions excused, and which exemptions excused nothing. */
function runSweep(root: string, exempt: readonly Exemption[]) {
  const needles = allNeedles();
  const units = FAMILIES.flatMap((family) => collect(family, root));
  const raw = scan(units, needles);
  const exempted = raw.filter((h) => exempt.some((e) => e.family === h.family && e.key === h.key));
  return {
    needles,
    units,
    files: new Set(units.map((u) => u.file)),
    hits: raw.filter((h) => !exempted.includes(h)),
    exempted,
    dead: deadExemptions(exempt, exempted),
  };
}

// ── The sweep ────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("no money figure or match length is typed into copy, help, blog, emails or Stripe descriptions", () => {
  it("scans every family against every figure, and finds none typed", () => {
    const { needles, units, files, hits, exempted, dead } = runSweep(ROOT, EXEMPT);
    console.log(`needles=${needles.length} files=${files.size} hits=${hits.length} (exempted=${exempted.length})`);

    // Anti-vacuity: figures to look for, and files to look in, in every family.
    expect(needles.length, "anti-vacuity: needles").toBeGreaterThan(0);
    expect(files.size, "anti-vacuity: files").toBeGreaterThan(0);
    for (const family of FAMILIES) {
      expect(units.filter((u) => u.family === family).length, `anti-vacuity: ${family} units scanned`).toBeGreaterThan(0);
    }
    // The money needles span every currency the seed sells in, and every kind of price the seed carries is among them: a pass, an AI pack, the Pro
    // plan's monthly and annual, the seat, an organisation add-on, a match-credit pack. Each is named from the seed itself.
    const money = needles.filter((n) => n.currency);
    expect(new Set(money.map((n) => n.currency)).size, "currencies covered").toBeGreaterThanOrEqual(4);
    const lookups = [
      stripePlans.passes[0]!.price.lookup_key,
      stripePlans.packs[0]!.price.lookup_key,
      stripePlans.plans[0]!.prices.monthly.lookup_key,
      stripePlans.plans[0]!.prices.annual.lookup_key,
      stripePlans.seats[0]!.price.lookup_key,
      stripePlans.org_addons[0]!.price.lookup_key,
    ];
    for (const lookup of lookups) {
      expect(money.some((n) => n.source.includes(lookup)), `a needle carries ${lookup}`).toBe(true);
    }
    expect(money.some((n) => n.source.includes("match-credit pack")), "a needle carries a match-credit pack").toBe(true);
    const lengths = lengthNeedles().map((n) => n.text);
    expect(lengths, "the pack-size line and the cap's length, in digits and in words").toEqual(
      expect.arrayContaining(["1 · 5 · 20", `${MAX_DURATION_MINUTES / 60} hours`, `${MAX_DURATION_MINUTES / 60}-hour`, "three hours", "three-hour"]),
    );

    expect(hits.map(describeHit)).toEqual([]);

    // An exemption that matches nothing could excuse a future figure: each must be a real hit, with a reason.
    expect(dead, "exemptions that match nothing").toEqual([]);
    for (const e of EXEMPT) expect(e.reason.length, `${e.key}: a reason is given`).toBeGreaterThan(40);
  });

  it("the sweep reports an exemption that excuses nothing (the check is wired into the sweep, not only defined)", () => {
    const ghost: Exemption = { family: "dictionary", key: "no.such.key.anywhere", reason: "an exemption for a key that does not exist, to prove the sweep reports it" };
    expect(runSweep(ROOT, [...EXEMPT, ghost]).dead).toEqual([ghost]);
    // And an exemption that is missing lets the real hit through: the meta description is what the real one excuses.
    const without = runSweep(ROOT, []);
    expect(without.hits.some((h) => h.key === EXEMPT[0]!.key), "the meta description is a real hit without its exemption").toBe(true);
  });

  it("an exemption that matches nothing is reported, and one that matches a hit is not", () => {
    const hit: Hit = { family: "dictionary", file: "f.json", key: "k.live", needle: { text: "£3", source: "s", re: /£3/ } };
    const live = { family: "dictionary" as const, key: "k.live", reason: "r" };
    const dead = { family: "dictionary" as const, key: "k.dead", reason: "r" };
    const otherFamily = { family: "help" as const, key: "k.live", reason: "r" };
    expect(deadExemptions([live], [hit])).toEqual([]);
    expect(deadExemptions([live, dead, otherFamily], [hit])).toEqual([dead, otherFamily]);
    expect(deadExemptions([live], [])).toEqual([live]);
  });

  // ── The money matcher: how people type a price ─────────────────────────────────────────────────────────────────────

  /** The seed's price for a pass in a currency, and a match-credit pack's: the figures the cases below type, read from the config, never written here. */
  const passMinor = (key: string, currency: string): number => {
    const price = stripePlans.passes.find((p) => p.key === key)!.price;
    return currency === stripePlans.currency ? price.unit_amount : (price.currency_options as Record<string, number>)[currency]!;
  };
  const packMinor = (size: number, currency: "gbp" | "usd" | "eur" | "inr"): number => {
    const pack = STREAM_CREDIT_PACKS.find((p) => p.size === size)!;
    return currency === "gbp" ? pack.gbpPence : (pack.options as Record<string, number>)[currency]!;
  };
  /** A WHOLE amount in a currency (no minor part) the seed sells at: the shape the "whole amount" cases need. Read from the seed, so the cases
   *  move with it; a currency with none is a premise failure, not a quiet skip (the 2026-12-06 pack prices left no whole pound or dollar one). */
  const wholeNeedle = (currency: string): Needle => {
    const n = allNeedles().find((x) => x.currency === currency && x.minor! % 100 === 0);
    if (!n) throw new Error(`premise: the seed sells nothing at a whole amount in ${currency}`);
    return n;
  };
  const needleFor = (currency: string, minor: number): Needle => {
    const n = allNeedles().find((x) => x.currency === currency && x.minor === minor);
    if (!n) throw new Error(`premise: no needle for ${currency} ${minor}`);
    return n;
  };
  /** `11.99` / `11,99` from minor units. */
  const decimal = (minor: number, sep: "." | ","): string => `${Math.trunc(minor / 100)}${sep}${String(minor % 100).padStart(2, "0")}`;
  const hasHit = (needle: Needle, text: string): boolean => scan([{ family: "help", file: "x.md", text }], [needle]).length === 1;

  it("every locale's own `Intl` rendering of every price is a hit (the matcher is a superset of how surfaces format money)", () => {
    let checked = 0;
    for (const needle of allNeedles().filter((n) => n.currency)) {
      for (const locale of LOCALES) {
        const text = formatMinor(needle.minor!, needle.currency as Currency, locale);
        expect(hasHit(needle, `Only ${text} a month.`), `${locale} ${needle.currency}: ${JSON.stringify(text)} for ${needle.source}`).toBe(true);
        checked += 1;
      }
    }
    console.log(`Intl renderings matched: ${checked}`);
    expect(checked, "anti-vacuity: renderings checked").toBeGreaterThan(LOCALES.length * 4);
  });

  it("catches a price as a fr, es or nl writer types it: the sign after or before the amount, a comma or a point, any space", () => {
    const usd = needleFor("usd", passMinor("event_pass", "usd"));
    const gbp = needleFor("gbp", passMinor("event_pass", "gbp"));
    const eur = needleFor("eur", passMinor("event_pass", "eur"));
    const cases: [Needle, string][] = [
      [usd, `Seulement ${decimal(usd.minor!, ",")} $ par événement`], // fr, sign after, plain space
      [usd, `Solo ${decimal(usd.minor!, ",")}\u00a0$US`], // fr, no-break space, regional sign
      [usd, `Solo $US ${decimal(usd.minor!, ",")}`], // fr, regional sign before the amount
      [usd, `Solo ${decimal(usd.minor!, ",")} US$`], // es
      [usd, `Slechts $${decimal(usd.minor!, ",")} per evenement`], // nl, sign before, comma
      [usd, `Slechts US$ ${decimal(usd.minor!, ",")}`], // nl, regional sign, space
      [gbp, `Solo ${decimal(gbp.minor!, ",")} £ por evento`], // es
      [gbp, `Seulement ${decimal(gbp.minor!, ",")}\u202f£GB`], // fr, narrow no-break space
      [gbp, `Seulement £GB ${decimal(gbp.minor!, ",")}`], // regional sign before the amount
      [gbp, `Only GB£${decimal(gbp.minor!, ".")}`],
      [eur, `Slechts €${decimal(eur.minor!, ",")}`], // nl
      [eur, `Slechts € ${decimal(eur.minor!, ",")}`], // nl, space after the sign
      [eur, `Solo ${decimal(eur.minor!, ",")}\u00a0€`], // es
      [usd, `Only ${decimal(usd.minor!, ".")} USD`], // ISO code after
      [usd, `Only USD ${decimal(usd.minor!, ".")}`], // ISO code before
      [usd, `Only US$${decimal(usd.minor!, ".")}`],
      [gbp, `Only &pound;${decimal(gbp.minor!, ".")}`], // entity
      [gbp, `Only &#163;${decimal(gbp.minor!, ".")}`],
      [eur, `Only &euro;${decimal(eur.minor!, ".")}`],
      [gbp, `Only ${decimal(gbp.minor!, ".")}&nbsp;GBP`],
    ];
    for (const [needle, text] of cases) expect(hasHit(needle, text), `a typed price is missed: ${JSON.stringify(text)}`).toBe(true);
    expect(cases.length, "anti-vacuity: forms checked").toBeGreaterThan(10);
  });

  it("catches a whole amount written with decimals, and the thousands of a large one in any locale's grouping", () => {
    const gbp12 = wholeNeedle("gbp");
    const usd15 = wholeNeedle("usd");
    const inrBig = needleFor("inr", packMinor(20, "inr")); // a four-digit whole amount
    const whole = (n: Needle) => String(Math.trunc(n.minor! / 100));
    const inrWhole = whole(inrBig);
    expect(inrBig.minor! % 100, "premise: the large rupee amount is whole").toBe(0);
    expect(inrWhole.length, "premise: the large rupee amount has thousands to group").toBeGreaterThanOrEqual(4);
    const cases: [Needle, string][] = [
      [gbp12, `Five for £${whole(gbp12)}`],
      [gbp12, `Five for £${whole(gbp12)}.00`],
      [gbp12, `Five for £${whole(gbp12)},00`],
      [gbp12, `Five for ${whole(gbp12)}.0 £`],
      [usd15, `Five for $${whole(usd15)}.00`],
      [usd15, `Five for ${whole(usd15)},00 USD`],
      [inrBig, `Twenty for ₹${inrWhole}`],
      [inrBig, `Twenty for ₹${inrWhole.slice(0, -3)},${inrWhole.slice(-3)}`],
      [inrBig, `Twenty for ${inrWhole.slice(0, -3)}.${inrWhole.slice(-3)} INR`],
      [inrBig, `Twenty for ${inrWhole.slice(0, -3)}\u202f${inrWhole.slice(-3)} ₹`],
      [inrBig, `Twenty for Rs. ${inrWhole}`],
    ];
    for (const [needle, text] of cases) expect(hasHit(needle, text), `a typed price is missed: ${JSON.stringify(text)}`).toBe(true);
    expect(cases.length, "anti-vacuity: forms checked").toBeGreaterThan(8);
  });

  it("never takes a piece of a longer number, or another amount, for a figure", () => {
    const gbp12 = wholeNeedle("gbp");
    const usd15 = wholeNeedle("usd");
    const eur = needleFor("eur", passMinor("event_pass", "eur"));
    const w15 = String(Math.trunc(usd15.minor! / 100));
    const w12 = String(Math.trunc(gbp12.minor! / 100));
    const notHits: [Needle, string][] = [
      [usd15, `$${w15}0`], // $150
      [usd15, `$${w15}.005`],
      [usd15, `$${w15}.50`],
      [usd15, `$${w15},5`],
      [usd15, `$${w15}0.00`],
      [usd15, `$1${w15}`], // $115
      [usd15, `1${w15} USD`], // 115 USD: the amount is the tail of a longer number, with a marker after it
      [usd15, `1.${w15} USD`], // 1.15 USD
      [usd15, `${w15}.005 USD`],
      [gbp12, `£${w12}.50`],
      [gbp12, `£${w12}0`],
      [gbp12, `£1.${w12}`], // 12 as the pence of another amount
      [gbp12, `${w12} teams`], // a bare number is not a price
      [eur, `${decimal(eur.minor!, ".")}5 €`],
      [usd15, `MUSD ${w15}`], // an ISO code inside a word
    ];
    for (const [needle, text] of notHits) expect(hasHit(needle, text), `a different figure is taken for ${needle.text}: ${JSON.stringify(text)}`).toBe(false);
    expect(notHits.length, "anti-vacuity: non-hits checked").toBeGreaterThan(10);
    // Each non-hit has a hit beside it: the same text with the amount stopped where the figure stops.
    expect(hasHit(usd15, `$${w15}.`), "sentence end is a boundary").toBe(true);
    expect(hasHit(usd15, `($${w15})`), "a bracket is a boundary").toBe(true);
  });

  it("a plain-text needle takes a whole figure only", () => {
    const re = plainRegExp("3 hours");
    expect(re.test("up to 13 hours")).toBe(false);
    expect(re.test("up to 3 hours.")).toBe(true);
    expect(plainRegExp("1 · 5 · 20").test("sizes 1 · 5 · 20.")).toBe(true);
  });

  // ── A planted figure is caught in each family ──────────────────────────────────────────────────────────────────────
  //
  // For every family: build a temporary tree in the family's own layout, plant one needle in the file a person reads, run THE SAME collector and scan, and see
  // exactly one hit, attributed to that family. A clean sweep over the real tree proves nothing unless this can fail.

  const NEEDLE = needleFor("gbp", packMinor(5, "gbp"));
  const PRICE = NEEDLE.text; // the 5-pack's pound price, as English formats it
  const PLANT: Record<Family, { path: string; content: string }[]> = {
    dictionary: [{ path: "src/dictionaries/en/marketing.json", content: JSON.stringify({ "x.y": `Five credits for ${PRICE}.` }) }],
    help: [{ path: "content/help/billing/x.md", content: `# X\n\nA pack costs ${PRICE}.\n` }],
    blog: [{ path: "content/blog/x.md", content: `---\ntitle: X\n---\nA pack costs ${PRICE}.\n` }],
    marketing: [{ path: "src/app/[lang]/(marketing)/x/page.tsx", content: `export default () => <p>A pack costs ${PRICE}.</p>;\n` }],
    // Both homes of email copy: the template folder, and the sender module that holds the other subjects and bodies.
    email: [
      { path: "src/lib/email-templates/x.ts", content: `export const body = "A pack costs ${PRICE}.";\n` },
      { path: "src/lib/email.ts", content: `export const subject = \`Your pack: ${PRICE}\`;\n` },
    ],
    // Both homes of Stripe copy: the seed's product, and the code that builds an invoice or Checkout.
    stripe: [
      {
        path: "src/config/stripe-plans.json",
        content: JSON.stringify({ packs: [{ key: "x", product: { name: "X", description: `A pack of five for ${PRICE}.` } }] }),
      },
      {
        path: "src/lib/x-checkout.ts",
        content: `export const call = { invoice_data: { description: \`Pack of five: ${PRICE}\` } };\n`,
      },
    ],
  };

  it("the planted figure is something the sweep looks for: the 5-credit GBP price", () => {
    expect(NEEDLE.text).toBe(formatMinor(packMinor(5, "gbp"), "gbp", "en"));
    expect(NEEDLE.source).toContain("match-credit pack 5");
  });

  for (const family of FAMILIES) {
    for (const plant of PLANT[family]) {
      it(`catches a figure planted in the ${family} family, in ${plant.path}`, () => {
        const root = mkdtempSync(join(tmpdir(), "no-typed-figures-"));
        try {
          const { path, content } = plant;
          // The control first: the family's layout with no figure in it is clean, so a hit below can only be the planted one.
          mkdirSync(dirname(join(root, path)), { recursive: true });
          writeFileSync(join(root, path), content.split(PRICE).join("a fee"));
          expect(scan(collect(family, root), [NEEDLE]), `${family}: the control tree is clean`).toEqual([]);
          expect(collect(family, root).length, `${family}: the collector found the planted file`).toBeGreaterThan(0);

          writeFileSync(join(root, path), content);
          const hits = scan(collect(family, root), [NEEDLE]);
          expect(hits.map(describeHit), `${family}: exactly the planted figure`).toHaveLength(1);
          expect(hits[0]!.family).toBe(family);
          expect(hits[0]!.file).toBe(path);
          expect(hits[0]!.needle.text).toBe(NEEDLE.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });
    }
  }

  it("catches a price typed the way a fr, es and nl writer types it, planted in a dictionary of that language", () => {
    const usd = needleFor("usd", passMinor("event_pass", "usd"));
    const gbp = needleFor("gbp", passMinor("event_pass", "gbp"));
    const eur = needleFor("eur", passMinor("event_pass", "eur"));
    const planted: [string, Needle, string][] = [
      ["fr", usd, `À partir de ${decimal(usd.minor!, ",")} $`],
      ["es", gbp, `Desde ${decimal(gbp.minor!, ",")} £`],
      ["nl", eur, `Vanaf €${decimal(eur.minor!, ",")}`],
      ["es", usd, `Desde $${decimal(usd.minor!, ",")}`],
      ["nl", usd, `Vanaf $${decimal(usd.minor!, ",")}`],
    ];
    for (const [locale, needle, copy] of planted) {
      const root = mkdtempSync(join(tmpdir(), "no-typed-figures-"));
      try {
        const path = `src/dictionaries/${locale}/marketing.json`;
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), JSON.stringify({ "pricing.example": copy }));
        const hits = scan(collect("dictionary", root), [needle]);
        expect(hits.map(describeHit), `${locale}: ${copy}`).toHaveLength(1);
        expect(hits[0]!.file).toBe(path);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  it("does not read a test file as marketing copy, and a Stripe $comment is not a description", () => {
    const root = mkdtempSync(join(tmpdir(), "no-typed-figures-"));
    try {
      const page = join(root, "src/app/[lang]/(marketing)/x/__tests__/page.test.tsx");
      mkdirSync(dirname(page), { recursive: true });
      writeFileSync(page, `expect(text).toContain("${PRICE}");\n`);
      expect(scan(collect("marketing", root), [NEEDLE]), "a test's expected string is not copy").toEqual([]);
      mkdirSync(join(root, "src/config"), { recursive: true });
      writeFileSync(
        join(root, "src/config/stripe-plans.json"),
        JSON.stringify({ $comment: `costs ${PRICE}`, packs: [{ key: "x", product: { name: "X", description: "no figure" } }] }),
      );
      expect(scan(collect("stripe", root), [NEEDLE])).toEqual([]);
      expect(collect("stripe", root).length, "the description was read").toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
