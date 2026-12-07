// No money figure and no match length is TYPED into copy a person reads (plan-limits F5, part 3).
//
// A price, a pack size and the length a credit's match may run each have one authority: the Stripe seed (`stripe-plans.json`), `STREAM_CREDIT_PACKS`
// and the relay's `MAX_DURATION_MINUTES`. Surfaces that quote them read them (a help `{{price:…}}` token, a dictionary placeholder filled at render,
// a page that formats the seed). A figure TYPED into prose is a second copy, and a second copy is what drifts: the pricing meta description still
// said "$11.99" after the pass moved, and two articles kept a typed "3 hours" after the cap became a constant.
//
// The needles are built from today's config, never typed here: every pass, AI-pack, size-pack and match-credit-pack amount in every currency it is sold
// in, formatted the way surfaces format money (`formatMinor`, in every dictionary locale), the pack-size line the product page prints ("1 · 5 · 20"),
// and the cap's length ("3 hours"). The "{n} credit per match" needles are not here: that sweep is D1's to extend.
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

// ── Needles ──────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Needle {
  text: string;
  /** Where the figure comes from, for the failure message: "pass event_pass gbp en". */
  source: string;
}

interface Priced {
  label: string;
  price: { unit_amount: number; currency_options: Record<string, number> };
}

/** Every amount a product is sold at, as `[currency, amountMinor]`: the seed's base currency and each currency option. */
function amountsOf(price: Priced["price"]): [string, number][] {
  return [[stripePlans.currency, price.unit_amount], ...Object.entries(price.currency_options)];
}

function moneyNeedles(): Needle[] {
  const sold: { label: string; amounts: [string, number][] }[] = [
    ...stripePlans.passes.map((p) => ({ label: `pass ${p.key}`, amounts: amountsOf(p.price) })),
    ...stripePlans.packs.map((p) => ({ label: `AI pack ${p.key}`, amounts: amountsOf(p.price) })),
    ...stripePlans.size_packs.map((p) => ({ label: `size pack ${p.key}`, amounts: amountsOf(p.price) })),
    ...STREAM_CREDIT_PACKS.map((p) => ({
      label: `match-credit pack ${p.size}`,
      amounts: [["gbp", p.gbpPence], ...Object.entries(p.options)] as [string, number][],
    })),
  ];
  const out: Needle[] = [];
  for (const { label, amounts } of sold) {
    for (const [currency, amountMinor] of amounts) {
      for (const locale of LOCALES) {
        out.push({ text: formatMinor(amountMinor, currency as Currency, locale), source: `${label} ${currency} ${locale}` });
      }
    }
  }
  return out;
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
  return [{ text: STREAM_CREDIT_PACKS.map((p) => p.size).join(" · "), source: "STREAM_CREDIT_PACKS sizes" }, ...lengths];
}

/** Needles deduplicated by text (the same string can come from two currencies or locales), keeping the first source. */
function allNeedles(): Needle[] {
  const seen = new Map<string, Needle>();
  for (const n of [...moneyNeedles(), ...lengthNeedles()]) if (!seen.has(n.text)) seen.set(n.text, n);
  return [...seen.values()];
}

// ── The scan ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Currency spaces differ by locale (no-break and narrow no-break); copy and needles are compared with them folded to one space. */
const fold = (s: string): string => s.replace(/[   ]/g, " ");
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A needle matches as a WHOLE figure: not inside a longer number ("£3" in "£30" or "£3.50", "3 hours" in "13 hours"). */
const matcher = (needle: string): RegExp => new RegExp(`(?<![\\d.,])${escape(fold(needle))}(?!\\d|[.,]\\d)`);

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
  const matchers = needles.map((needle) => ({ needle, re: matcher(needle.text) }));
  const hits: Hit[] = [];
  for (const unit of units) {
    const text = fold(unit.text);
    for (const { needle, re } of matchers) if (re.test(text)) hits.push({ family: unit.family, file: unit.file, key: unit.key, needle });
  }
  return hits;
}

/** The ONE figure typed into copy on purpose, exempted by the name of its key, with the reason it cannot read the source. */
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

const describeHit = (h: Hit) => `${h.family} ${h.file}${h.key ? ` [${h.key}]` : ""}: types "${h.needle.text}" (${h.needle.source})`;

// ── The sweep ────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("no money figure or match length is typed into copy, help, blog, emails or Stripe descriptions", () => {
  it("scans every family against every figure, and finds none typed", () => {
    const needles = allNeedles();
    const units = FAMILIES.flatMap((family) => collect(family, ROOT));
    const files = new Set(units.map((u) => u.file));
    const raw = scan(units, needles);
    const exempted = raw.filter((h) => EXEMPT.some((e) => e.family === h.family && e.key === h.key));
    const hits = raw.filter((h) => !exempted.includes(h));
    console.log(`needles=${needles.length} files=${files.size} hits=${hits.length} (exempted=${exempted.length})`);

    // Anti-vacuity: figures to look for, and files to look in, in every family.
    expect(needles.length, "anti-vacuity: needles").toBeGreaterThan(0);
    expect(files.size, "anti-vacuity: files").toBeGreaterThan(0);
    for (const family of FAMILIES) {
      expect(units.filter((u) => u.family === family).length, `anti-vacuity: ${family} units scanned`).toBeGreaterThan(0);
    }
    // The money needles span every currency the seed sells in and every locale, and the two length needles are really there.
    expect(new Set(moneyNeedles().map((n) => n.source.split(" ").at(-2))).size, "currencies covered").toBeGreaterThanOrEqual(4);
    const lengths = lengthNeedles().map((n) => n.text);
    expect(lengths, "the pack-size line and the cap's length, in digits and in words").toEqual(
      expect.arrayContaining(["1 · 5 · 20", `${MAX_DURATION_MINUTES / 60} hours`, `${MAX_DURATION_MINUTES / 60}-hour`, "three hours", "three-hour"]),
    );

    expect(hits.map(describeHit)).toEqual([]);

    // An exemption that matches nothing could excuse a future figure: each must be a real hit, with a reason.
    expect(deadExemptions(EXEMPT, exempted), "exemptions that match nothing").toEqual([]);
    for (const e of EXEMPT) expect(e.reason.length, `${e.key}: a reason is given`).toBeGreaterThan(40);
  });

  it("an exemption that matches nothing is reported, and one that matches a hit is not", () => {
    const hit: Hit = { family: "dictionary", file: "f.json", key: "k.live", needle: { text: "£3", source: "s" } };
    const live = { family: "dictionary" as const, key: "k.live", reason: "r" };
    const dead = { family: "dictionary" as const, key: "k.dead", reason: "r" };
    const otherFamily = { family: "help" as const, key: "k.live", reason: "r" };
    expect(deadExemptions([live], [hit])).toEqual([]);
    expect(deadExemptions([live, dead, otherFamily], [hit])).toEqual([dead, otherFamily]);
    expect(deadExemptions([live], [])).toEqual([live]);
  });

  it("the matcher takes a whole figure only, never a piece of a longer number", () => {
    const re = matcher("£3");
    expect(re.test("only £3 a match")).toBe(true);
    expect(re.test("£3.")).toBe(true);
    expect(re.test("£30")).toBe(false);
    expect(re.test("£3.50")).toBe(false);
    expect(matcher("3 hours").test("up to 13 hours")).toBe(false);
    expect(matcher("3 hours").test("up to 3 hours.")).toBe(true);
    // A currency space is folded, so a no-break space in the copy still matches the needle's plain one.
    expect(matcher("14 €").test(fold("only 14 € here"))).toBe(true);
  });

  // ── A planted figure is caught in each family ──────────────────────────────────────────────────────────────────────
  //
  // For every family: build a temporary tree in the family's own layout, plant one needle in the file a person reads, run THE SAME collector and scan, and see
  // exactly one hit, attributed to that family. A clean sweep over the real tree proves nothing unless this can fail.

  const NEEDLE = allNeedles().find((n) => n.source.startsWith("match-credit pack 5 gbp en"))!;
  const PLANT: Record<Family, { path: string; content: string }[]> = {
    dictionary: [{ path: "src/dictionaries/en/marketing.json", content: JSON.stringify({ "x.y": `Five credits for ${NEEDLE.text}.` }) }],
    help: [{ path: "content/help/billing/x.md", content: `# X\n\nA pack costs ${NEEDLE.text}.\n` }],
    blog: [{ path: "content/blog/x.md", content: `---\ntitle: X\n---\nA pack costs ${NEEDLE.text}.\n` }],
    marketing: [{ path: "src/app/[lang]/(marketing)/x/page.tsx", content: `export default () => <p>A pack costs ${NEEDLE.text}.</p>;\n` }],
    // Both homes of email copy: the template folder, and the sender module that holds the other subjects and bodies.
    email: [
      { path: "src/lib/email-templates/x.ts", content: `export const body = "A pack costs ${NEEDLE.text}.";\n` },
      { path: "src/lib/email.ts", content: `export const subject = \`Your pack: ${NEEDLE.text}\`;\n` },
    ],
    // Both homes of Stripe copy: the seed's product, and the code that builds an invoice or Checkout.
    stripe: [
      {
        path: "src/config/stripe-plans.json",
        content: JSON.stringify({ packs: [{ key: "x", product: { name: "X", description: `A pack of five for ${NEEDLE.text}.` } }] }),
      },
      {
        path: "src/lib/x-checkout.ts",
        content: `export const call = { invoice_data: { description: \`Pack of five: ${NEEDLE.text}\` } };\n`,
      },
    ],
  };

  it("the planted figure is something the sweep looks for: the 5-credit GBP price", () => {
    expect(NEEDLE, "the 5-credit GBP price is among the needles").toBeDefined();
    expect(NEEDLE.text).toBe(formatMinor(STREAM_CREDIT_PACKS.find((p) => p.size === 5)!.gbpPence, "gbp", "en"));
  });

  for (const family of FAMILIES) {
    for (const plant of PLANT[family]) {
      it(`catches a figure planted in the ${family} family, in ${plant.path}`, () => {
        const root = mkdtempSync(join(tmpdir(), "no-typed-figures-"));
        try {
          const { path, content } = plant;
          // The control first: the family's layout with no figure in it is clean, so a hit below can only be the planted one.
          mkdirSync(dirname(join(root, path)), { recursive: true });
          writeFileSync(join(root, path), content.split(NEEDLE.text).join("a fee"));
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

  it("does not read a test file as marketing copy, and a Stripe $comment is not a description", () => {
    const root = mkdtempSync(join(tmpdir(), "no-typed-figures-"));
    try {
      const page = join(root, "src/app/[lang]/(marketing)/x/__tests__/page.test.tsx");
      mkdirSync(dirname(page), { recursive: true });
      writeFileSync(page, `expect(text).toContain("${NEEDLE.text}");\n`);
      expect(scan(collect("marketing", root), [NEEDLE]), "a test's expected string is not copy").toEqual([]);
      mkdirSync(join(root, "src/config"), { recursive: true });
      writeFileSync(
        join(root, "src/config/stripe-plans.json"),
        JSON.stringify({ $comment: `costs ${NEEDLE.text}`, packs: [{ key: "x", product: { name: "X", description: "no figure" } }] }),
      );
      expect(scan(collect("stripe", root), [NEEDLE])).toEqual([]);
      expect(collect("stripe", root).length, "the description was read").toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
