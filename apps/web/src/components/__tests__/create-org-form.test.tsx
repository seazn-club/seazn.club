import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement, ReactNode } from "react";
import {
  BillRow,
  CreateOrgForm,
  eligibility,
  fullBillOffers,
  priceBlocksSubmit,
  submitLabel,
  type AttachPriceRead,
  type CreateOrgGroup,
} from "../create-org-form";
import { propsOf, renderIsland, textOf, walk } from "./_hook-harness";
import ConsoleLink from "@/components/ui/console-link";
import { DictProvider } from "@/components/i18n/dict-provider";
import { plural, t } from "@/lib/i18n-runtime";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";

// next/navigation is used by the client container; stub for the SSR render.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// This component's billing data arrives in an effect and this repo's vitest
// environment is `node` with no jsdom (see lib/billing-group-view.ts) — so a
// render test would run no effect and assert against the name-only markup it
// returns before the fetch lands. The DECISIONS the picker makes are therefore
// tested directly against the real English catalog, which is what a screenshot
// or an e2e would ultimately read. `msg` here is the exact interpolation the
// component runs (lib/i18n-runtime `t`), so these strings are the shipped ones.
const enDict = uiEn as unknown as Dict;
const msg = (key: MessageKey, vars?: Record<string, string | number>) =>
  t(enDict, key, vars);
/** The real plural selection (Intl.PluralRules) against a locale's own dictionary — what `useMsgPlural` binds in the island. */
const pluralIn = (dict: Dict, locale: "en" | "es" | "fr" | "nl") => (key: string, count: number, vars?: Record<string, string | number>) =>
  plural(dict, key, count, locale, vars);
const msgPlural = pluralIn(enDict, "en");

const proGroup: CreateOrgGroup = {
  id: "sub_pro",
  plan_key: "pro",
  status: "active",
  cancel_at_period_end: false,
  has_live_subscription: true,
  accepts_orgs: true,
  next_attach_on_paid_place: false,
  max_orgs: 5,
  orgs: [{ id: "o1", name: "Riverside" }],
};

// max_orgs 1 with one org on it → always Full, so it is offered but disabled.
const fullGroup: CreateOrgGroup = {
  id: "sub_full",
  plan_key: "pro",
  status: "active",
  cancel_at_period_end: false,
  has_live_subscription: true,
  accepts_orgs: true,
  next_attach_on_paid_place: false,
  max_orgs: 1,
  orgs: [{ id: "o2", name: "Northside" }],
};

describe("create-org-form billing decisions", () => {
  it("(a) offers an eligible group and marks a full one disabled with 'Full'", () => {
    expect(eligibility(proGroup, msg)).toEqual({ eligible: true });

    const full = eligibility(fullGroup, msg);
    expect(full.eligible).toBe(false);
    expect(full.reason).toBe("Full");
  });

  // Extra organisation places are arranged by our team: a full bill on a plan
  // that has places offers the CONTACT page, never the Add-ons tab, which no longer sells one. /contact is a public page, so no
  // membership decides whether the link can be followed.
  it("a full Pro bill's refusal carries the contact link", () => {
    const full = eligibility(fullGroup, msg);
    expect(full.reason).toBe("Full");
    expect(full.contactHref).toBe("/contact?topic=more-orgs");
  });

  it("an ELIGIBLE group never carries a contact link (it has room)", () => {
    expect(eligibility(proGroup, msg)).toEqual({ eligible: true });
  });

  // The pill is asserted alongside every absence: a contactHref that is undefined because the FULL branch was never reached would
  // prove nothing.
  it("offers no contact link on a Community bill — permanently full, and the way past it is an upgrade", () => {
    const seen = eligibility({ ...fullGroup, plan_key: "community" }, msg);
    expect(seen.reason).toBe("Full");
    expect(seen.contactHref).toBeUndefined();
  });

  // The brief: "no other refusal shows it". Each refusal that outranks FULL, on a bill that IS full and on Pro (which holds places),
  // so the link's absence can only come from the refusal's own branch. The reason is asserted beside it, as above.
  it("no refusal but FULL carries the contact link — overdue, scheduled to cancel and not active, each on a full Pro bill", () => {
    const cases: [string, Partial<CreateOrgGroup>, string][] = [
      ["overdue", { status: "past_due" }, "Payment overdue"],
      ["scheduled to cancel", { cancel_at_period_end: true }, "Scheduled to cancel"],
      ["not active", { status: "canceled" }, "Not active"],
    ];
    let checked = 0;
    for (const [name, change, reason] of cases) {
      const seen = eligibility({ ...fullGroup, ...change }, msg);
      expect(seen.eligible, name).toBe(false);
      expect(seen.reason, name).toBe(reason);
      expect(seen.contactHref, `${name}: no contact link`).toBeUndefined();
      checked += 1;
    }
    expect(checked, "anti-vacuity: every refusal that outranks FULL was judged").toBe(3);
    // PREMISE: the same bill, with none of those, IS the full refusal that carries the link.
    expect(eligibility(fullGroup, msg).contactHref).toBe("/contact?topic=more-orgs");
  });

  it("a full bill that is ALSO overdue gives the overdue reason and no contact link", () => {
    // More places on a bill whose card is declining is not the remedy.
    const seen = eligibility({ ...fullGroup, status: "past_due" }, msg);
    expect(seen.reason).toBe("Payment overdue");
    expect(seen.contactHref).toBeUndefined();
  });

  it("reads each ineligibility reason from the catalog", () => {
    expect(eligibility({ ...proGroup, status: "past_due" }, msg).reason).toBe(
      "Payment overdue",
    );
    expect(
      eligibility({ ...proGroup, cancel_at_period_end: true }, msg).reason,
    ).toBe("Scheduled to cancel");
    expect(eligibility({ ...proGroup, status: "unpaid" }, msg).reason).toBe(
      "Not active",
    );
  });

  it("(b) prices the submit button from the preview amount, with WHEN it is paid", () => {
    // A yearly bill charges the card at the click; a
    // monthly bill adds the amount to the next invoice. The label says which —
    // "{amount} now" on a monthly bill was the copy defect this fixes.
    // $9.00 → formatMinor drops the decimals on whole amounts (the repo helper
    // billing-group-panel uses).
    expect(
      submitLabel({
        choice: "add",
        price: { kind: "priced", preview: { amount_minor: 900, currency: "usd", timing: "now" } },
        msg,
      }),
    ).toBe("Create & add — $9 charged now");

    // A fractional amount keeps its cents, and a monthly bill says "next invoice".
    expect(
      submitLabel({
        choice: "add",
        price: { kind: "priced", preview: { amount_minor: 1350, currency: "usd", timing: "next_invoice" } },
        msg,
      }),
    ).toBe("Create & add — $13.50 on your next invoice");
  });

  it("labels a free move without a price", () => {
    // The server's "nothing to pay" (a freed paid slot), a bill with no live
    // subscription, and a trial: all three charge nothing.
    let checked = 0;
    for (const price of [
      { kind: "priced", preview: null },
      { kind: "no_charge", reason: "no_bill" },
      { kind: "no_charge", reason: "trial" },
    ] as AttachPriceRead[]) {
      expect(submitLabel({ choice: "add", price, msg }), JSON.stringify(price)).toBe("Create & add to this bill");
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("an attach onto a paid extra place says there is no extra charge", () => {
    expect(
      submitLabel({ choice: "add", price: { kind: "no_charge", reason: "paid_place" }, msg }),
    ).toBe("Create & add — no extra charge");
  });

  it("a price still loading, or one that could not be read, never reads as free — and blocks submit", () => {
    const free = msg("orgNew.createAndAddFree");
    const rows: [AttachPriceRead, string][] = [
      [{ kind: "loading" }, "Checking the price…"],
      [{ kind: "failed" }, "Create & add — price not checked"],
    ];
    let checked = 0;
    for (const [price, label] of rows) {
      expect(submitLabel({ choice: "add", price, msg })).toBe(label);
      expect(label).not.toBe(free);
      expect(priceBlocksSubmit(price), price.kind).toBe(true);
      checked++;
    }
    expect(checked).toBe(2);
    // The positive pair: every known answer lets the payer submit.
    for (const price of [
      { kind: "priced", preview: null },
      { kind: "priced", preview: { amount_minor: 1, currency: "usd", timing: "now" } },
      { kind: "no_charge", reason: "paid_place" },
    ] as AttachPriceRead[])
      expect(priceBlocksSubmit(price), JSON.stringify(price)).toBe(false);
    expect(priceBlocksSubmit(null)).toBe(false);
  });

  it("(c) 'Bill this separately' keeps the plain create label", () => {
    expect(submitLabel({ choice: "separate", price: null, msg })).toBe(
      "Create organization",
    );
  });

  it("(d) the terminal done-state action navigates with a fixed label", () => {
    // After a create where the attach failed the org already exists, so the
    // page swaps the create button for this navigate-only action. The label is
    // read straight from the catalog — no interpolation.
    expect(msg("orgNew.continueToBoard")).toBe("Continue to your board");
  });

  it("(e) no eligible bills disables 'add' and shows the muted hint", () => {
    // The component filters exactly this way; a lone Full group leaves nothing
    // to add to, so the 'Add to an existing bill' radio is disabled.
    const groups = [fullGroup];
    const eligibleGroups = groups.filter((g) => eligibility(g, msg).eligible);
    expect(eligibleGroups.length).toBe(0);
    expect(msg("orgNew.bill.noneEligible")).toBe(
      "No eligible bills — each needs an open slot on Pro.",
    );
  });
});

// The decisions above are only half of it: `eligibility` could return a
// perfect contactHref that no markup ever reads, or markup could render the link
// for every row regardless. These render the row a customer actually sees.
describe("BillRow (the rendered picker row)", () => {
  const renderRow = (g: CreateOrgGroup) =>
    renderToStaticMarkup(
      <ul>
        <BillRow g={g} msg={msg} msgPlural={msgPlural} selectedId="" onPick={() => {}} />
      </ul>,
    );

  /** The archetypal full bill: Pro, five of five. */
  const fullPro: CreateOrgGroup = {
    ...fullGroup,
    max_orgs: 5,
    orgs: [
      { id: "o2", name: "Northside", slug: "northside" },
      { id: "o3", name: "Eastside" },
      { id: "o4", name: "Westside" },
      { id: "o5", name: "Southside" },
      { id: "o6", name: "Uptown" },
    ],
  };

  it('a full Pro bill shows orgNew.bill.contactCta with href="/contact?topic=more-orgs" and no /settings/add-ons href', () => {
    const html = renderRow(fullPro);
    expect(html).toContain("Full");
    expect(html).toContain('href="/contact?topic=more-orgs"');
    // The sentence, not the key — this is the copy that ships, with the bill's own cap in it.
    expect(html).toContain("Need more than 5 organisations? Contact us");
    expect(html).not.toContain("/settings/add-ons");
    expect(html).not.toContain("Buy another slot");
  });

  // "Need more than 1 organisations?" read wrong wherever a bill's cap was 1: the noun now takes the form the
  // number it stands beside takes, in each locale. The sentences are typed from each language's grammar, never read from the catalog,
  // and each locale is held to BOTH forms, so neither a constant singular nor a constant plural passes.
  it("words the contact link in the form its number takes, in every locale (1 and 5)", () => {
    const expected: Record<"en" | "es" | "fr" | "nl", [Dict, string, string]> = {
      en: [enDict, "Need more than 1 organisation? Contact us", "Need more than 5 organisations? Contact us"],
      es: [uiEs as unknown as Dict, "¿Necesitas más de 1 organización? Contáctanos", "¿Necesitas más de 5 organizaciones? Contáctanos"],
      fr: [uiFr as unknown as Dict, "Besoin de plus de 1 organisation ? Contactez-nous", "Besoin de plus de 5 organisations ? Contactez-nous"],
      nl: [uiNl as unknown as Dict, "Meer dan 1 organisatie nodig? Neem contact op", "Meer dan 5 organisaties nodig? Neem contact op"],
    };
    const fullAt = (n: number): CreateOrgGroup => ({
      ...fullPro,
      max_orgs: n,
      orgs: fullPro.orgs.slice(0, n),
    });
    let checked = 0;
    for (const [locale, [dict, one, five]] of Object.entries(expected) as [keyof typeof expected, [Dict, string, string]][]) {
      const localMsg = (key: MessageKey, vars?: Record<string, string | number>) => t(dict, key, vars);
      for (const [n, sentence] of [[1, one], [5, five]] as const) {
        const html = renderToStaticMarkup(
          <ul>
            <BillRow g={fullAt(n)} msg={localMsg} msgPlural={pluralIn(dict, locale)} selectedId="" onPick={() => {}} />
          </ul>,
        );
        expect(html, `${locale} n=${n}: the link is drawn`).toContain('href="/contact?topic=more-orgs"');
        expect(html, `${locale} n=${n}`).toContain(`>${sentence}<`);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: four locales, two numbers each").toBe(8);
  });

  it("keeps the link OUTSIDE the row button, which is disabled and inert", () => {
    // An anchor inside a button is invalid HTML, and a disabled button
    // swallows pointer events for its entire subtree — a link nested there
    // renders perfectly and cannot be clicked.
    const html = renderRow(fullPro);
    expect(html).toContain("disabled=");
    const buttonClose = html.indexOf("</button>");
    expect(buttonClose).toBeGreaterThan(-1);
    expect(html.indexOf("<a ")).toBeGreaterThan(buttonClose);
  });

  it("draws the Full pill but NO link on a bill whose plan has no places", () => {
    // Positive discriminator: the row still renders and still says Full, so
    // this is the link's absence and not an unrendered row.
    const html = renderRow({ ...fullPro, plan_key: "community" });
    expect(html).toContain("Full");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("Contact us");
  });

  it("draws neither pill nor link on a bill with room", () => {
    const html = renderRow(proGroup);
    expect(html).toContain("Riverside");
    expect(html).not.toContain("Full");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("disabled=");
  });

  it("names the FIRST org and counts the rest — never the whole join", () => {
    // The archetypal customer for this feature is a 5/5 Pro bill, and joining
    // every name ran ~119 characters / three wrapped lines at 375px.
    const fiveUp: CreateOrgGroup = {
      ...proGroup,
      max_orgs: 5,
      orgs: [
        { id: "o1", name: "Riverside Netball Club", slug: "riverside" },
        { id: "o2", name: "Northside Netball Club" },
        { id: "o3", name: "Eastside Netball Club" },
        { id: "o4", name: "Westside Netball Club" },
        { id: "o5", name: "Southside Netball Club" },
      ],
    };
    const html = renderRow(fiveUp);
    expect(html).toContain("Riverside Netball Club +4 more");
    // The discriminator that makes the count real rather than a coincidence:
    // the four other names are NOT on screen.
    expect(html).not.toContain("Northside");
    expect(html).not.toContain("Southside");
  });

  it("uses the singular form for exactly one other bill member", () => {
    // en reads the same either way; fr does not ("autre" / "autres"), and the
    // key pair is what carries that. Picking `.other` for a count of 1 would
    // be invisible in English for ever.
    const twoUp: CreateOrgGroup = {
      ...proGroup,
      orgs: [
        { id: "o1", name: "Riverside", slug: "riverside" },
        { id: "o2", name: "Northside" },
      ],
    };
    expect(msg("orgNew.bill.andMore.one", { name: "Riverside", count: 1 })).toBe(
      "Riverside +1 more",
    );
    expect(renderRow(twoUp)).toContain("Riverside +1 more");
  });

  it("names a lone bill member with no suffix at all", () => {
    // The common case must not read "Riverside +0 more".
    const html = renderRow(proGroup);
    expect(html).toContain("Riverside");
    expect(html).not.toContain("more");
  });

  it("falls back to the plan when every organisation on the bill has lost its name", () => {
    // `name` is optional on the payer-gated payload, so a bill of nameless
    // organisations is representable. Blanking this fallback leaves the picker
    // with an unlabelled row, and every other test in this file stays green.
    const nameless: CreateOrgGroup = {
      ...proGroup,
      orgs: [{ id: "o1", name: null }, { id: "o2" }],
    };
    const html = renderRow(nameless);
    // Read out of the NAME span specifically: the subline renders "Pro" from
    // `planLabel`, so a bare `toContain` would pass against an empty label.
    const [, label] =
      new RegExp(`id="bill-name-${nameless.id}"[^>]*>([^<]*)<`).exec(html) ?? [];
    expect(label).toBe("pro");
  });

  it("describes the link by its bill's name — several full bills, several links", () => {
    // Without this, two full bills put two links reading the same sentence
    // on one page with nothing to tell them apart.
    const html = renderRow(fullPro);
    const [, id] = /id="(bill-name-[^"]+)"/.exec(html) ?? [];
    expect(id).toBe(`bill-name-${fullPro.id}`);
    expect(html).toContain(`aria-describedby="${id}"`);
  });
});

// Every bill full is the archetypal state for this feature — one Pro bill at
// 5/5 — and it is the one state where the picker CANNOT be opened: its toggle
// is disabled while nothing is eligible, so the rows (and their links) never
// render. The way forward has to be offered beside the "no eligible bills" note.
describe("fullBillOffers (the picker cannot be opened)", () => {
  const fullPro: CreateOrgGroup = { ...fullGroup, max_orgs: 5, orgs: fullGroup.orgs.concat([{ id: "x1" }, { id: "x2" }, { id: "x3" }, { id: "x4" }]) };
  const CONTACT = "/contact?topic=more-orgs";

  it("offers the contact page for a full bill with places, when none is eligible", () => {
    expect(fullBillOffers([fullPro], msg)).toEqual([{ n: 5, href: CONTACT }]);
  });

  it("offers nothing while ANY bill is eligible — the rows are reachable then", () => {
    // Otherwise the same way forward is offered twice on one screen.
    expect(fullBillOffers([proGroup, fullPro], msg)).toEqual([]);
  });

  it("skips the full bills whose plan has no places, and keeps the rest", () => {
    const community = { ...fullPro, id: "sub_comm", plan_key: "community" };
    expect(fullBillOffers([community, fullPro], msg)).toEqual([{ n: 5, href: CONTACT }]);
  });

  it("several full bills with the same cap share ONE link; a different cap gets its own", () => {
    // The link goes to one page whichever bill it is offered for, so two copies of one sentence would read as two different things.
    const second = { ...fullPro, id: "sub_full_2" };
    expect(fullBillOffers([fullPro, second], msg)).toEqual([{ n: 5, href: CONTACT }]);
    const bigger = { ...fullPro, id: "sub_full_3", max_orgs: 8, orgs: fullPro.orgs.concat([{ id: "y1" }, { id: "y2" }, { id: "y3" }]) };
    expect(fullBillOffers([fullPro, second, bigger], msg)).toEqual([
      { n: 5, href: CONTACT },
      { n: 8, href: CONTACT },
    ]);
  });

  it("offers nothing when there are no bills at all", () => {
    expect(fullBillOffers([], msg)).toEqual([]);
  });
});

// The wiring, end to end: the groups arrive the way they do in a browser — through the effect — and the links are read out of the
// island's own tree.
describe("CreateOrgForm island (the wiring, end to end)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** BillRow is hookless, so the harness can expand it — which is the only way
   *  the row's own link is visible from the form's tree. */
  const expandRows = (node: ReactNode): ReactElement[] => {
    const top = walk(node);
    const rows = top.filter((el) => el.type === BillRow);
    return [
      ...top,
      ...rows.flatMap((el) => walk(BillRow(propsOf(el) as Parameters<typeof BillRow>[0]))),
    ];
  };

  function mount(groups: CreateOrgGroup[], opts: { preview?: unknown; created?: unknown } = {}) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          String(url).includes("/api/billing/groups")
            ? { ok: true, data: groups }
            : String(url).includes("/api/billing/group/attach/preview")
              ? { ok: true, data: { preview: opts.preview ?? null } }
              : { ok: true, data: opts.created ?? { id: "org-new" } },
      })),
    );
    return renderIsland(CreateOrgForm, {}, expandRows);
  }

  /** Every link the form draws: a plain anchor (the contact page is a marketing page outside the console, so a full navigation), or
   *  a console link if one ever came back. */
  const linksIn = (tree: ReactElement[]) => tree.filter((el) => el.type === "a" || el.type === ConsoleLink);
  const buttonNamed = (tree: ReactElement[], label: string) =>
    tree.find((el) => el.type === "button" && textOf(el) === label);

  const fullPro: CreateOrgGroup = {
    ...fullGroup,
    max_orgs: 5,
    orgs: [
      { id: "o2", name: "Northside Netball", slug: "northside" },
      { id: "o3", name: "Eastside" },
      { id: "o4", name: "Westside" },
      { id: "o5", name: "Southside" },
      { id: "o6", name: "Uptown" },
    ],
  };

  it("offers the contact page when the ONE bill is full and the picker is shut", async () => {
    const island = mount([fullPro]);
    await flush();

    // The discriminator: this is genuinely the unreachable state, not a row
    // that happens to be on screen.
    const toggle = buttonNamed(island.tree(), "Add to an existing bill");
    expect(propsOf(toggle!).disabled).toBe(true);
    expect(island.text()).toContain(
      "No eligible bills — each needs an open slot on Pro.",
    );

    const links = linksIn(island.tree());
    expect(links.map((l) => propsOf(l).href)).toEqual(["/contact?topic=more-orgs"]);
    // A plain anchor: /contact is outside the console.
    expect(links[0]!.type).toBe("a");
    expect(textOf(links[0]!)).toBe("Need more than 5 organisations? Contact us");
  });

  it("words the shut-picker offer in the singular for a bill full at ONE organisation", async () => {
    // The island's other render of the same sentence (the `.map` over `fullBillOffers`), at the number whose noun is singular. The
    // island is mounted without a provider, so English — the four locales are held at the row above, through the same helper.
    const island = mount([{ ...fullPro, max_orgs: 1, orgs: fullPro.orgs.slice(0, 1) }]);
    await flush();
    const links = linksIn(island.tree());
    expect(links.map((l) => textOf(l))).toEqual(["Need more than 1 organisation? Contact us"]);
  });

  it("makes no offer when the only full bill is Community (the way past it is an upgrade)", async () => {
    // Same shut picker — only the plan differs, so an absence here cannot be an unrendered form.
    const island = mount([{ ...fullGroup, plan_key: "community", has_live_subscription: false }]);
    await flush();
    expect(island.text()).toContain("No eligible bills");
    expect(linksIn(island.tree())).toEqual([]);
  });

  it("draws the row's contact link once the picker IS opened", async () => {
    const island = mount([proGroup, fullPro]);
    await flush();
    // Nothing yet: the default is "bill this separately", so no rows render.
    expect(linksIn(island.tree())).toEqual([]);

    (propsOf(buttonNamed(island.tree(), "Add to an existing bill")!).onClick as () => void)();
    await flush();

    const links = linksIn(island.tree());
    expect(links.map((l) => propsOf(l).href)).toEqual(["/contact?topic=more-orgs"]);
    expect(links[0]!.type).toBe("a");
    expect(textOf(links[0]!)).toBe("Need more than 5 organisations? Contact us");
  });

  // `fullBillOffers` is pinned at the function level, but the island renders its entries through a `.map` nothing else drives.
  it("renders one contact link per distinct cap when SEVERAL bills are full", async () => {
    const second: CreateOrgGroup = { ...fullPro, id: "sub_full_2", orgs: fullPro.orgs.map((o) => ({ ...o, id: `${o.id}b` })) };
    const bigger: CreateOrgGroup = {
      ...fullPro,
      id: "sub_full_3",
      max_orgs: 6,
      orgs: [...fullPro.orgs.map((o) => ({ ...o, id: `${o.id}c` })), { id: "o7c", name: "Lakeside" }],
    };
    const island = mount([fullPro, second, bigger]);
    await flush();

    const links = linksIn(island.tree());
    expect(links.map((l) => textOf(l))).toEqual([
      "Need more than 5 organisations? Contact us",
      "Need more than 6 organisations? Contact us",
    ]);
    expect(new Set(links.map((l) => propsOf(l).href))).toEqual(new Set(["/contact?topic=more-orgs"]));
  });

  // A ride-out or comped bill is a paid plan with no
  // Stripe subscription, and the server refuses every attach into it. The form
  // reads the server's `accepts_orgs` and never re-derives the rule — so these
  // fixtures differ from the live bill ONLY in that flag, never in a field the
  // form could compute it from.
  const rideOut: CreateOrgGroup = {
    ...proGroup,
    id: "sub_ride_out",
    accepts_orgs: false,
    max_orgs: 1,
    orgs: [{ id: "o9", name: "Ride Out Rovers", slug: "ride-out" }],
  };

  // `text()` reads the island's own output, where each BillRow is still an
  // unexpanded element; the bill names live INSIDE the rows, so they are read
  // out of the expanded tree instead.
  const named = (tree: ReactElement[], name: string) =>
    tree.some((el) => textOf(el).includes(name));

  it("a group with accepts_orgs false is not rendered as a choice", async () => {
    const island = mount([proGroup, rideOut]);
    await flush();
    (propsOf(buttonNamed(island.tree(), "Add to an existing bill")!).onClick as () => void)();
    await flush();
    // Positive pair first: the picker IS open and the open bill IS a row, so the
    // ride-out's absence is not an unrendered list.
    const rows = island.tree().filter((el) => el.type === BillRow);
    expect(rows.map((r) => (propsOf(r).g as CreateOrgGroup).id)).toEqual([proGroup.id]);
    expect(named(island.tree(), "Riverside")).toBe(true);
    expect(named(island.tree(), "Ride Out Rovers")).toBe(false);
  });

  it("accepts_orgs true, below the cap, is eligible", async () => {
    // The same bill with the flag flipped back IS a choice — so the test above
    // fails on the flag, not on anything else about the fixture.
    const reopened = { ...rideOut, accepts_orgs: true, max_orgs: 5 };
    expect(eligibility(reopened, msg)).toEqual({ eligible: true });
    const island = mount([reopened]);
    await flush();
    const toggle = buttonNamed(island.tree(), "Add to an existing bill");
    expect(propsOf(toggle!).disabled).toBe(false);
    (propsOf(toggle!).onClick as () => void)();
    await flush();
    expect(named(island.tree(), "Ride Out Rovers")).toBe(true);
  });

  it("a payer whose ONLY bill is closed sees no billing choice at all", async () => {
    // The empty case: with the closed bill filtered out there is nothing to
    // join, so the form reads exactly like a payer with no bill — no "Add to an
    // existing bill" toggle, no "No eligible bills" note pointing at a bill that
    // was never on offer.
    const island = mount([rideOut]);
    await flush();
    expect(buttonNamed(island.tree(), "Add to an existing bill")).toBeUndefined();
    expect(island.text()).not.toContain("No eligible bills");
    expect(named(island.tree(), "Ride Out Rovers")).toBe(false);
    // Positive discriminator: the form itself rendered (its name field and the
    // plain create action are there), so the absences above are not a blank tree.
    expect(island.text()).toContain("Organization name");
    expect(buttonNamed(island.tree(), "Create organization")).toBeDefined();
  });

  // The money line and the submit button state the
  // previewed amount WITH its timing, read off the preview the server sends.
  const openAdd = async (island: { tree: () => ReactElement[] }) => {
    (propsOf(buttonNamed(island.tree(), "Add to an existing bill")!).onClick as () => void)();
    await flush();
    await flush();
  };

  it("a monthly bill's attach is stated as on the next invoice, never 'now'", async () => {
    const island = mount([proGroup], {
      preview: { amount_minor: 699, currency: "usd", timing: "next_invoice" },
    });
    await flush();
    await openAdd(island);
    const text = island.tree().map(textOf).join(" ");
    expect(text).toContain("$6.99 on your next invoice");
    expect(text).not.toContain("$6.99 now");
    // The button names the same amount and the same timing.
    expect(buttonNamed(island.tree(), "Create & add — $6.99 on your next invoice")).toBeDefined();
  });

  it("a yearly bill's attach is stated as charged now", async () => {
    const island = mount([proGroup], {
      preview: { amount_minor: 6399, currency: "usd", timing: "now" },
    });
    await flush();
    await openAdd(island);
    const text = island.tree().map(textOf).join(" ");
    expect(text).toContain("$63.99 now");
    expect(text).not.toContain("next invoice");
    expect(buttonNamed(island.tree(), "Create & add — $63.99 charged now")).toBeDefined();
  });

  /** Type a name and submit the form, as a payer would. */
  const submit = async (island: ReturnType<typeof mount>) => {
    const input = island.tree().find((el) => el.type === "input");
    (propsOf(input!).onChange as (e: unknown) => void)({ target: { value: "Eastside" } });
    await flush();
    const form = island.tree().find((el) => el.type === "form");
    (propsOf(form!).onSubmit as (e: unknown) => Promise<void>)({ preventDefault: () => {} });
    await flush();
    await flush();
  };

  it("a declined charge reads the translated decline sentence, not the server's English", async () => {
    // The real `code` the route forwards — the server's own constant, so the
    // form's literal cannot drift from it unseen.
    const { CARD_DECLINED } = await import("@/lib/subscription-items");
    const island = mount([proGroup], {
      preview: { amount_minor: 6399, currency: "usd", timing: "now" },
      created: {
        id: "org-new",
        attach: { ok: false, reason: "SERVER ENGLISH SHOULD NOT SHOW", code: CARD_DECLINED },
      },
    });
    await flush();
    await openAdd(island);
    await submit(island);
    expect(island.text()).toContain(
      msg("orgNew.attachFailed", { reason: msg("billing.cardDeclined") }),
    );
    expect(island.text()).not.toContain("SERVER ENGLISH SHOULD NOT SHOW");
  });

  it("an attach failure with no code still shows the server's reason (the positive pair)", async () => {
    const island = mount([proGroup], {
      created: { id: "org-new", attach: { ok: false, reason: "This billing group has an unpaid invoice." } },
    });
    await flush();
    await openAdd(island);
    await submit(island);
    expect(island.text()).toContain(
      msg("orgNew.attachFailed", { reason: "This billing group has an unpaid invoice." }),
    );
  });

  // I4: on a bill that charges, the price is OWED before the
  // click. These drive the island with a preview route the test answers by
  // hand, so the in-between states can be read.
  type Answer = { ok: boolean; body: unknown };
  /** `orgs`: the answers `POST /api/orgs` gives, in order (then a plain created org). */
  function mountControlled(groups: CreateOrgGroup[], orgs: Answer[] = []) {
    const pending = new Map<string, Array<(a: Answer) => void>>();
    const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: { body?: string }) => {
        const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        posts.push({ url: String(url), body });
        if (String(url).includes("/api/billing/groups"))
          return { ok: true, json: async () => ({ ok: true, data: groups }) };
        if (String(url).includes("/api/billing/group/attach/preview")) {
          const id = String(body.subscription_id);
          const a = await new Promise<Answer>((resolve) =>
            pending.set(id, [...(pending.get(id) ?? []), resolve]),
          );
          return { ok: a.ok, json: async () => a.body };
        }
        const scripted = String(url) === "/api/orgs" ? orgs.shift() : undefined;
        if (scripted) return { ok: scripted.ok, json: async () => scripted.body };
        return { ok: true, json: async () => ({ ok: true, data: { id: "org-new", attach: { ok: true } } }) };
      }),
    );
    const island = renderIsland(CreateOrgForm, {}, expandRows);
    /** Answer the OLDEST unanswered preview for `id`. */
    const answer = async (id: string, a: Answer) => {
      const queue = pending.get(id) ?? [];
      const next = queue.shift();
      expect(next, `a preview for ${id} is waiting`).toBeDefined();
      next!(a);
      await flush();
      await flush();
    };
    const submitButton = () =>
      island.tree().find((el) => el.type === "button" && propsOf(el).type !== "button");
    const previewPosts = () => posts.filter((p) => p.url.includes("/attach/preview"));
    return { island, answer, submitButton, posts, previewPosts };
  }

  const priced = (amount_minor: number, timing: "now" | "next_invoice", proration_date = 1_790_000_000) => ({
    ok: true,
    body: { ok: true, data: { preview: { amount_minor, currency: "usd", timing, proration_date } } },
  });

  const typeName = async (island: { tree: () => ReactElement[] }) => {
    const input = island.tree().find((el) => el.type === "input");
    (propsOf(input!).onChange as (e: unknown) => void)({ target: { value: "Eastside" } });
    await flush();
  };

  it("while the price loads, submit is disabled and says it is checking — never the free label", async () => {
    const c = mountControlled([proGroup]);
    await flush();
    await typeName(c.island);
    await openAdd(c.island);

    expect(c.previewPosts()).toHaveLength(1);
    expect(textOf(c.submitButton()!)).toBe("Checking the price…");
    expect(propsOf(c.submitButton()!).disabled).toBe(true);

    // A submit that gets through anyway (Enter in the name field) posts nothing.
    const form = c.island.tree().find((el) => el.type === "form");
    await (propsOf(form!).onSubmit as (e: unknown) => Promise<void>)({ preventDefault: () => {} });
    expect(c.posts.filter((p) => p.url === "/api/orgs")).toHaveLength(0);

    // The positive pair: once priced, the figure shows and submit is open.
    await c.answer(proGroup.id, priced(6399, "now"));
    expect(textOf(c.submitButton()!)).toBe("Create & add — $63.99 charged now");
    expect(propsOf(c.submitButton()!).disabled).toBe(false);
  });

  it("a failed price shows a retry line and keeps submit shut; the retry reads it again", async () => {
    const c = mountControlled([proGroup]);
    await flush();
    await typeName(c.island);
    await openAdd(c.island);
    await c.answer(proGroup.id, { ok: false, body: { ok: false, error: "Stripe is down" } });

    expect(c.island.text()).toContain("We couldn't check what adding to this bill costs.");
    expect(textOf(c.submitButton()!)).toBe("Create & add — price not checked");
    expect(propsOf(c.submitButton()!).disabled).toBe(true);
    expect(c.island.text()).not.toContain("Create & add to this bill");

    const retry = buttonNamed(c.island.tree(), "Try again");
    expect(retry).toBeDefined();
    (propsOf(retry!).onClick as () => void)();
    await flush();
    expect(c.previewPosts()).toHaveLength(2);
    await c.answer(proGroup.id, priced(699, "next_invoice"));
    expect(c.island.text()).not.toContain("We couldn't check");
    expect(textOf(c.submitButton()!)).toBe("Create & add — $6.99 on your next invoice");
    expect(propsOf(c.submitButton()!).disabled).toBe(false);
  });

  it("a network failure reads as failed too, not as free", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/billing/groups"))
          return { ok: true, json: async () => ({ ok: true, data: [proGroup] }) };
        throw new TypeError("Failed to fetch");
      }),
    );
    const island = renderIsland(CreateOrgForm, {}, expandRows);
    await flush();
    await openAdd(island);
    expect(island.text()).toContain("We couldn't check what adding to this bill costs.");
    expect(island.text()).not.toContain("Create & add to this bill");
  });

  it("a bill change re-prices, and a late answer for the bill left behind lands on nothing", async () => {
    const yearly: CreateOrgGroup = { ...proGroup, id: "sub_yearly", orgs: [{ id: "oy", name: "Yearly Club" }] };
    const monthly: CreateOrgGroup = { ...proGroup, id: "sub_monthly", orgs: [{ id: "om", name: "Monthly Club" }] };
    const c = mountControlled([monthly, yearly]);
    await flush();
    await typeName(c.island);
    await openAdd(c.island);
    await c.answer(monthly.id, priced(699, "next_invoice"));
    expect(textOf(c.submitButton()!)).toBe("Create & add — $6.99 on your next invoice");

    // Pick the yearly bill: the monthly figure is gone at once.
    const row = c.island.tree().find((el) => el.type === BillRow && (propsOf(el).g as CreateOrgGroup).id === yearly.id);
    (propsOf(row!).onPick as (id: string) => void)(yearly.id);
    await flush();
    expect(textOf(c.submitButton()!)).toBe("Checking the price…");
    expect(c.island.text()).not.toContain("$6.99");

    // Back to monthly and on to yearly again, so an OLDER yearly read is still
    // in flight when the newest one answers.
    const rowM = c.island.tree().find((el) => el.type === BillRow && (propsOf(el).g as CreateOrgGroup).id === monthly.id);
    (propsOf(rowM!).onPick as (id: string) => void)(monthly.id);
    await flush();
    const rowY = c.island.tree().find((el) => el.type === BillRow && (propsOf(el).g as CreateOrgGroup).id === yearly.id);
    (propsOf(rowY!).onPick as (id: string) => void)(yearly.id);
    await flush();
    expect(c.previewPosts().map((p) => p.body.subscription_id)).toEqual([
      monthly.id,
      yearly.id,
      monthly.id,
      yearly.id,
    ]);
    // The two stale reads answer first, the current one last: neither stale
    // answer may land.
    await c.answer(yearly.id, priced(6399, "now")); // the older yearly read (stale)
    expect(textOf(c.submitButton()!)).toBe("Checking the price…");
    await c.answer(monthly.id, priced(699, "next_invoice")); // stale
    expect(textOf(c.submitButton()!)).toBe("Checking the price…");
    await c.answer(yearly.id, priced(7000, "now")); // the current read
    expect(textOf(c.submitButton()!)).toBe("Create & add — $70 charged now");
  });

  const pressCreate = async (island: { tree: () => ReactElement[] }) => {
    const form = island.tree().find((el) => el.type === "form");
    await (propsOf(form!).onSubmit as (e: unknown) => Promise<void>)({ preventDefault: () => {} });
    await flush();
    await flush();
  };

  it("a raise taken with the organisation not added reads the translated sentence (re-review ruling 2), never the server's English", async () => {
    const rows = [
      { code: "charged_not_added", key: "billing.group.attach.chargedNotAdded" },
      { code: "billed_not_added", key: "billing.group.attach.billedNotAdded" },
    ] as const;
    let checked = 0;
    for (const r of rows) {
      const c = mountControlled([proGroup], [
        { ok: true, body: { ok: true, data: { id: "org-new", attach: { ok: false, reason: "SERVER ENGLISH", code: r.code } } } },
      ]);
      await flush();
      await typeName(c.island);
      await openAdd(c.island);
      await c.answer(proGroup.id, priced(6399, "now"));
      await pressCreate(c.island);
      expect(c.island.text(), r.code).toContain(msg("orgNew.attachFailed", { reason: msg(r.key) }));
      expect(c.island.text()).not.toContain("SERVER ENGLISH");
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("an expired price: nothing is created, the payer reads why, the price is checked again, and the next press sends at the new moment (re-review m-c)", async () => {
    const c = mountControlled([proGroup], [
      { ok: false, body: { ok: false, error: "SERVER ENGLISH", code: "preview_expired" } },
    ]);
    await flush();
    await typeName(c.island);
    await openAdd(c.island);
    await c.answer(proGroup.id, priced(6399, "now", 1_790_000_001));
    await pressCreate(c.island);

    const creates = () => c.posts.filter((p) => p.url === "/api/orgs");
    expect(creates()).toHaveLength(1);
    expect(creates()[0]!.body.attachProrationDate).toBe(1_790_000_001);
    expect(c.island.text()).toContain(msg("billing.group.attach.previewExpired"));
    expect(c.island.text()).not.toContain("SERVER ENGLISH");
    // Checked again at once: a second preview read is in flight, and the old
    // figure is not offered meanwhile.
    expect(c.previewPosts()).toHaveLength(2);
    expect(textOf(c.submitButton()!)).toBe("Checking the price…");

    await c.answer(proGroup.id, priced(6300, "now", 1_790_000_999));
    expect(textOf(c.submitButton()!)).toBe("Create & add — $63 charged now");
    expect(propsOf(c.submitButton()!).disabled).toBe(false);
    await pressCreate(c.island);
    expect(creates()).toHaveLength(2);
    expect(creates()[1]!.body).toMatchObject({ attachToGroupId: proGroup.id, attachProrationDate: 1_790_000_999 });
  });

  it("an unused paid extra place: no price is asked for, and the button says no extra charge", async () => {
    const paidPlace: CreateOrgGroup = { ...proGroup, next_attach_on_paid_place: true };
    const c = mountControlled([paidPlace]);
    await flush();
    await typeName(c.island);
    await openAdd(c.island);
    expect(c.previewPosts()).toHaveLength(0);
    expect(textOf(c.submitButton()!)).toBe("Create & add — no extra charge");
    expect(propsOf(c.submitButton()!).disabled).toBe(false);
  });

  it("the create sends the moment the stated figure was priced at", async () => {
    const c = mountControlled([proGroup]);
    await flush();
    await typeName(c.island);
    await openAdd(c.island);
    await c.answer(proGroup.id, priced(6399, "now", 1_790_000_123));
    const form = c.island.tree().find((el) => el.type === "form");
    await (propsOf(form!).onSubmit as (e: unknown) => Promise<void>)({ preventDefault: () => {} });
    await flush();
    const create = c.posts.filter((p) => p.url === "/api/orgs");
    expect(create).toHaveLength(1);
    expect(create[0]!.body).toMatchObject({ attachToGroupId: proGroup.id, attachProrationDate: 1_790_000_123 });
  });
});

describe("CreateOrgForm (SSR baseline)", () => {
  it("renders the name-only form before any billing group loads", () => {
    const html = renderToStaticMarkup(
      <DictProvider dict={enDict} locale="en">
        <CreateOrgForm />
      </DictProvider>,
    );
    expect(html).toContain("Organization name");
    // The default action is the plain create button; the billing fieldset only
    // appears once at least one owned group has been fetched.
    expect(html).toContain("Create organization");
    expect(html).not.toContain("Add to an existing bill");
  });
});
