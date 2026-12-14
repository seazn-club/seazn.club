// The Add-ons tab's rendered surface (v17 gap #293, SPEC-6 §A5).
//
// WHY THIS FILE EXISTS. `getAddOnsTab` is thoroughly tested and the page's
// every branch was, until it existed, tested by nothing — no module imported
// it, so each conditional could be replaced by a literal and the whole suite
// stayed green (`{view.capReduced && (` -> `{true && (` told every healthy
// payer their bill needed attention).
//
// The tab SELLS nothing: extra organisation
// places are arranged by our team, so a bill that can hold them shows how many
// it has and how to ask for more, to every viewer — payer or member alike.
//
// Rendered as a server component: it is an async function returning an element
// tree, so it can simply be awaited and walked. Its dependencies are mocked at
// the module boundary; the DICTIONARY is real, so a key that was never added to
// en/ui.json renders as itself and fails these assertions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { walk, propsOf, textOf } from "@/components/__tests__/_hook-harness";
import { SettingsShell } from "../../_components/settings-nav";
import type { AddOnsTabView } from "@/server/usecases/add-ons-tab";

// `requireBillingPage`, not `requireOrgPage`: the billing tabs admit the
// group's PAYER alongside the org's members (v17 gap #333), and `viaPayer` is
// what tells the page which of the two it is rendering for.
const pageAuthState = vi.hoisted(() => ({ viaPayer: false }));
vi.mock("@/server/page-auth", () => ({
  requireBillingPage: vi.fn(async () => ({
    org: { id: "org-1", slug: "acme", role: pageAuthState.viaPayer ? null : "owner" },
    user: { id: "user-1" },
    auth: { orgId: "org-1", userId: "user-1" },
    canEdit: !pageAuthState.viaPayer,
    viaPayer: pageAuthState.viaPayer,
  })),
}));
vi.mock("@/server/usecases/add-ons-tab", () => ({ getAddOnsTab: vi.fn() }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "usd") }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => "en") }));
vi.mock("@/lib/i18n", async () => {
  // The real `t`, so interpolation and misses behave exactly as they do in
  // production; only the server-only dictionary LOADER is stubbed. It HONOURS
  // the locale it is handed — a loader that always answered English would make
  // the locale test below vacuous, since the page could ignore `locale`
  // entirely and still be handed the right dictionary.
  const runtime = await vi.importActual<typeof import("@/lib/i18n-runtime")>(
    "@/lib/i18n-runtime",
  );
  const en = (await import("@/dictionaries/en/ui.json")).default;
  const es = (await import("@/dictionaries/es/ui.json")).default;
  const fr = (await import("@/dictionaries/fr/ui.json")).default;
  const nl = (await import("@/dictionaries/nl/ui.json")).default;
  const byLocale: Record<string, typeof en> = { en, es, fr, nl };
  return {
    getDictionary: async (locale: string) => byLocale[locale] ?? en,
    t: runtime.t,
    // The real `plural` too, and for the same reason: the unlimited summary is
    // chosen by Intl.PluralRules against the locale the page resolved, and a
    // stub that always answered `.other` would make the singular case below
    // vacuous — which is the exact defect that case exists for (W8 F2).
    plural: runtime.plural,
  };
});

import { getAddOnsTab } from "@/server/usecases/add-ons-tab";
import { resolveLocale } from "@/lib/resolve-locale";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import AddOnsSettingsPage from "../page";

const view = vi.mocked(getAddOnsTab);

/** A healthy Pro group; each test overrides only what it is about. */
function makeView(overrides: Partial<AddOnsTabView> = {}): AddOnsTabView {
  return {
    planKey: "pro",
    hasLiveSubscription: true,
    addonAvailable: true,
    orgCap: 7,
    capReduced: false,
    liveOrgCount: 5,
    extraOrgCount: 2,
    ...overrides,
  };
}

/** Anything that would let a viewer change the places from this page: a form control, or the old island by name. */
const isControl = (el: ReactElement) =>
  el.type === "input" ||
  el.type === "button" ||
  el.type === "form" ||
  (typeof el.type === "function" && /ExtraOrgsControl/.test(el.type.name)) ||
  "data-extra-org-count" in ((el.props as Record<string, unknown> | null) ?? {});

async function render(overrides: Partial<AddOnsTabView> = {}) {
  view.mockResolvedValue(makeView(overrides));
  const tree = await AddOnsSettingsPage({ params: Promise.resolve({ orgSlug: "acme" }) });
  const elements = walk(tree);
  return {
    text: textOf(tree),
    controls: elements.filter(isControl),
    contactLinks: elements.filter((el) => el.type === "a" && propsOf(el).href === "/contact?topic=more-orgs"),
  };
}

/** The staff-only note, as the English catalog renders it for `n` places. */
const staffOnly = (n: number) =>
  `Extra organisation places are arranged by our team. This bill has ${n}. Contact us to change them.`;
const COMMUNITY = "Add-ons are available on Pro.";
const NO_LIVE = "Extra organisations need an active paid subscription.";
const UNLIMITED = "Your plan already covers unlimited organisations";
const PAUSED =
  "Adding organisations is paused right now — either this bill needs attention or an organisation on it is suspended.";

beforeEach(() => {
  view.mockReset();
  // English unless a test says otherwise — `mockResolvedValue` persists.
  vi.mocked(resolveLocale).mockResolvedValue("en");
});

describe("Add-ons page — extra organisation places are arranged by our team", () => {
  it("renders no stepper/ExtraOrgsControl markup and shows addOns.extraOrgs.staffOnly with the bill's place count", async () => {
    const { controls, text, contactLinks } = await render({ extraOrgCount: 2 });
    expect(text).toContain(staffOnly(2));
    expect(controls).toEqual([]);
    // The way to ask: a plain link to the contact page (outside the console, so a full navigation).
    expect(contactLinks).toHaveLength(1);
    expect(textOf(contactLinks[0]!)).toBe("Contact us");
  });

  it("states the bill's OWN count — a different bill, a different number", async () => {
    // Pairs with the test above: a literal in the copy would pass one of the two.
    const { text } = await render({ extraOrgCount: 0 });
    expect(text).toContain(staffOnly(0));
    expect(text).not.toContain(staffOnly(2));
  });

  it("tells a member who does not pay the same thing — there is nothing payer-only left on this tab", async () => {
    pageAuthState.viaPayer = false;
    const { text, controls } = await render();
    expect(text).toContain(staffOnly(2));
    expect(text).not.toContain("Only the person who pays");
    expect(controls).toEqual([]);
  });

  it("does NOT show the note to a community group — it has no places at all", async () => {
    const { text, contactLinks } = await render({
      planKey: "community",
      addonAvailable: false,
      orgCap: 1,
      extraOrgCount: 0,
    });
    expect(text).toContain(COMMUNITY);
    expect(text).not.toContain("arranged by our team");
    expect(contactLinks).toEqual([]);
  });

  // ── W8 F1: the unlimited arm, and why its predicate needs BOTH halves ────
  //
  // The arm sits FIRST in the ladder, so its predicate decides for every state
  // below it. `orgCap === null` ALONE is not "the plan is unlimited":
  // `purchasedCapacity` (lib/billing-group.ts) answers null from three
  // producers, and only one of them is the plan's own catalog row. A staff
  // `int_value = null` override on a PRO group answers null too — a shape
  // `add-ons-tab.test.ts` already seeds and pins — and that group may hold
  // places right now. Same `orgCap: null`, opposite `addonAvailable`, opposite
  // outcomes: either case ALONE is satisfied by a one-clause predicate.
  it("tells a group with no ceiling (a staff grant of unlimited on a plan that sells no add-on) and nothing to sell that there is nothing to add", async () => {
    const { text } = await render({
      planKey: "community",
      orgCap: null,
      addonAvailable: false,
      extraOrgCount: 0,
    });
    expect(text).toContain(UNLIMITED);
    // The defect F1 is named for: an unlimited plan fails `addonAvailable` as
    // well, so it used to land in the Community arm and be told to upgrade past
    // a limit it does not have.
    expect(text).not.toContain(COMMUNITY);
    expect(text).not.toContain("arranged by our team");
  });

  it("STILL states the places of a group whose unlimited cap is a staff override", async () => {
    const { text } = await render({ orgCap: null, addonAvailable: true, extraOrgCount: 2 });
    expect(text).toContain(staffOnly(2));
    expect(text).not.toContain(UNLIMITED);
    expect(text).not.toContain(COMMUNITY);
  });

  it("tells a group with no live subscription why, rather than stating places it cannot hold", async () => {
    const { text } = await render({ hasLiveSubscription: false });
    expect(text).toContain(NO_LIVE);
    expect(text).not.toContain("arranged by our team");
  });
});

describe("Add-ons page — the cap-reduced notice", () => {
  it("warns when the resolver's cap is reduced, and STILL states the places", async () => {
    const { text } = await render({ capReduced: true });
    expect(text).toContain(PAUSED);
    expect(text).toContain(staffOnly(2));
  });

  it("does not warn a healthy group", async () => {
    // The negative half. `{true && (` in place of `{view.capReduced && (`
    // tells every paying customer their bill is in arrears.
    const { text } = await render({ capReduced: false });
    expect(text).not.toContain(PAUSED);
    expect(text).toContain(staffOnly(2));
  });
});

// ONE boolean, MORE THAN ONE state — and they do not share a remedy:
//
//   · a resolver degradation the payer can act on: dunning past its 14-day
//     grace, a never-paid first invoice, an expired trial. Reachable and
//     MEASURED — add-ons-tab.test.ts pins a past_due Pro group at admission 3
//     against a purchased 7.
//   · every organisation suspended while the group holds an unlimited staff
//     comp (`groupOrgLimit`'s degenerate branch drops per-org overrides).
//     Moderation, on a bill that is perfectly up to date. Also pinned there.
//
// The shipped sentence named only the first — "until this bill is up to date,
// sort that out on the Billing tab" — which told the second group to fix a bill
// that was fine and sent them to a tab with nothing to do on it. Until the arm
// is SPLIT (which needs the usecase to report a cause, not just a boolean), the
// sentence has to be true for both, and that is a property of all four shipped
// locales rather than of the one the page renders above.
const DICTS: Record<string, Record<string, string>> = {
  en: enUi,
  es: esUi,
  fr: frUi,
  nl: nlUi,
};
// The VOCABULARY of each cause, not a table of the phrasings we happen to ship
// — a denylist of sentences is defeated by the next reword.
const NAMES_SUSPENSION: Record<string, RegExp> = {
  en: /\bsuspended\b/i,
  es: /suspendid/i,
  fr: /suspendue/i,
  nl: /geschorst/i,
};
const NAMES_BILLING_TAB: Record<string, RegExp> = {
  en: /\bBilling\b/,
  es: /Facturación/,
  fr: /Facturation/,
  nl: /Facturering/,
};
// The SECOND remedy, pinned separately because it is the ONLY actionable one
// for half the states that reach this notice: a group suspended by moderation
// has a bill in perfect order, so "check the Billing tab" sends it to a tab
// with nothing on it and contacting us is all that is left. A reword that
// tightened the sentence by dropping this clause would have kept both pins
// above green while leaving that group told to do nothing that helps.
//
// Vocabulary again, not a sentence — and NOT a cognate guess: Spanish ships
// "soporte" where French and Dutch ship the English "support", so a single
// shared regex would have been wrong for exactly one locale. The alternates
// are the words a rewrite would plausibly reach for instead.
const NAMES_SUPPORT: Record<string, RegExp> = {
  en: /\b(support|help ?desk)\b/i,
  es: /\b(soporte|asistencia)\b/i,
  fr: /\b(support|assistance)\b/i,
  nl: /\b(support|ondersteuning|klantenservice)\b/i,
};

describe("addOns.capReduced — true for EVERY state that reaches it", () => {
  for (const [locale, dict] of Object.entries(DICTS)) {
    it(`${locale} names the suspension cause as well as the bill`, () => {
      const sentence = dict["addOns.capReduced"];
      expect(sentence).toBeTruthy();
      // The billing half is what the OLD copy already said, so it is the
      // discriminator: it proves the string is the notice and not an empty
      // lookup, and it stops a fix for one cause deleting the other.
      expect(sentence).toMatch(NAMES_BILLING_TAB[locale]);
      // The half nothing pinned. Every locale shipped a sentence that denied
      // this state existed.
      expect(sentence).toMatch(NAMES_SUSPENSION[locale]);
    });

    it(`${locale} still offers the contact-support remedy`, () => {
      // Its OWN test rather than a fourth assertion above: vitest stops a test
      // at its first failing expect, so a reword that dropped the support
      // clause would be reported as whichever earlier assertion happened to
      // break first, or not at all.
      const sentence = dict["addOns.capReduced"];
      expect(sentence).toBeTruthy();
      // Discriminator: the notice really is the string we looked up (the
      // suspension half is the one this wave added, so it cannot be inherited
      // from an older copy) — without it an empty or renamed key would make
      // the support assertion fail for the wrong reason.
      expect(sentence).toMatch(NAMES_SUSPENSION[locale]);
      expect(sentence).toMatch(NAMES_SUPPORT[locale]);
    });
  }
});

// The control the notice used to point at ("you can still change or remove the extra organisations below") is gone, so no
// locale may still promise it. Pinned per locale on each one's own wording of that clause.
const POINTS_AT_A_CONTROL_BELOW: Record<string, RegExp> = {
  en: /change or remove/i,
  es: /cambiar o quitar/i,
  fr: /modifier ou retirer/i,
  nl: /wijzigen of verwijderen/i,
};
describe("addOns.capReduced — points at no control that is gone", () => {
  for (const [locale, dict] of Object.entries(DICTS)) {
    it(`${locale} no longer offers to change the places below`, () => {
      const sentence = dict["addOns.capReduced"];
      // Discriminator: the string IS the notice.
      expect(sentence).toMatch(NAMES_BILLING_TAB[locale]);
      expect(sentence).not.toMatch(POINTS_AT_A_CONTROL_BELOW[locale]);
    });
  }
});

describe("Add-ons page — what it states", () => {
  it("renders in the VIEWER's locale, the note and its count included", async () => {
    vi.mocked(resolveLocale).mockResolvedValue("fr");
    const { text } = await render({ extraOrgCount: 3 });
    expect(text).toContain(frUi["addOns.intro"]);
    expect(text).toContain((frUi as Record<string, string>)["addOns.extraOrgs.staffOnly"]!.replace("{n}", "3"));
  });

  it("states the capacity the customer BOUGHT", async () => {
    expect((await render({ liveOrgCount: 5, orgCap: 7 })).text).toContain(
      "Using 5 organisations out of 7 on this bill.",
    );
  });

  /**
   * "Using 1 of 7 organisation on this bill": the form was chosen by the COUNT while the noun stood next to the
   * CAP. In every locale the noun now stands next to the number it agrees with — the count, the number the form is chosen by. French
   * already read that way and must not regress. Typed from each language's grammar, never read from the catalog; both forms per
   * locale, so neither a constant singular nor a constant plural passes, and the wrong shape is asserted absent beside each.
   */
  it("agrees the noun with the number beside it, in every locale (1 of 7 and 2 of 7)", async () => {
    const expected: Record<string, [string, string, RegExp]> = {
      en: ["Using 1 organisation out of 7 on this bill.", "Using 2 organisations out of 7 on this bill.", /\b1 of 7 organisation\b/],
      es: [
        "Usando 1 organización de un máximo de 7 en esta factura.",
        "Usando 2 organizaciones de un máximo de 7 en esta factura.",
        /\b1 de 7 organización\b/,
      ],
      fr: ["1 organisation utilisée sur 7 pour cette facture.", "2 organisations utilisées sur 7 pour cette facture.", /1 organisations/],
      nl: [
        "1 organisatie in gebruik van maximaal 7 op deze rekening.",
        "2 organisaties in gebruik van maximaal 7 op deze rekening.",
        /\b1 van 7 organisatie\b/,
      ],
    };
    let checked = 0;
    for (const [locale, [one, two, wrong]] of Object.entries(expected)) {
      vi.mocked(resolveLocale).mockResolvedValue(locale as never);
      const single = (await render({ liveOrgCount: 1, orgCap: 7 })).text;
      expect(single, `${locale}, 1 of 7`).toContain(one);
      expect(single, `${locale}, 1 of 7: not the old shape`).not.toMatch(wrong);
      expect((await render({ liveOrgCount: 2, orgCap: 7 })).text, `${locale}, 2 of 7`).toContain(two);
      checked += 1;
    }
    expect(checked, "anti-vacuity: all four locales").toBe(4);
  });

  it("says so plainly when the plan sets no limit, rather than printing null", async () => {
    const { text } = await render({ orgCap: null, liveOrgCount: 4 });
    expect(text).toContain("Using 4 organisations on this bill");
    expect(text).not.toContain("null");
  });

  /**
   * W8 F2. `addOns.cap.summaryUnlimited` was one flat string interpolated by
   * `t()`, so a group holding a single organisation — much the commonest shape,
   * since a group starts at one — read "Using 1 organisationS on this bill".
   *
   * Asserted at BOTH ends: the singular has to be in the markup, and the plural
   * form at this count has to be absent. The positive alone is satisfied by a
   * page that prints both; the negative alone by a page that prints neither.
   * The case above (four organisations) stays as it is — together they are the
   * pair that holds `plural()` to a real selection rather than to a constant.
   */
  it("counts a single organisation in the singular, not 'Using 1 organisations'", async () => {
    const { text } = await render({ orgCap: null, liveOrgCount: 1 });
    expect(text).toContain("Using 1 organisation on this bill");
    expect(text).not.toContain("Using 1 organisations");
  });

  /**
   * F16. The FINITE-cap sentence (`addOns.cap.summary`) had the identical
   * defect as F2's unlimited half, in the state a plain Community group hits
   * ordinarily: a cap of 1 (`plan_entitlements` orgs.max_owned) and a count of
   * 1 read "Using 1 of 1 organisationS on this bill". Same positive/negative
   * pair as the case above, on the branch that carries a `cap` as well.
   */
  it("counts a single-of-one cap in the singular, not 'Using 1 organisations out of 1'", async () => {
    const { text } = await render({ liveOrgCount: 1, orgCap: 1 });
    expect(text).toContain("Using 1 organisation out of 1 on this bill");
    expect(text).not.toContain("Using 1 organisations");
  });
});

describe("Add-ons page — a payer who is not a member of this club (v17 gap #333)", () => {
  beforeEach(() => {
    pageAuthState.viaPayer = true;
  });
  afterEach(() => {
    pageAuthState.viaPayer = false;
  });

  it("is told the same as anyone else — the places are arranged by our team", async () => {
    const { text, controls } = await render();
    expect(text).toContain(staffOnly(2));
    expect(controls).toEqual([]);
  });

  // This used to be phrased about a BACK LINK: the page had no navigation of
  // its own, so the one link out was the whole question, and it was withheld
  // from a payer because the Settings index it points at is member-gated and
  // would 404 on them. The page now carries the Settings rail instead, and the
  // rail is eleven links into that same member-gated area — so the rule is
  // unchanged and the thing it applies to got bigger.
  it("is not offered navigation into a Settings area that would 404 on them", async () => {
    view.mockResolvedValue(makeView());
    const tree = await AddOnsSettingsPage({ params: Promise.resolve({ orgSlug: "acme" }) });
    // `walk` inspects the ELEMENT tree, so the shell is what is visible here —
    // it is the component that decides, and SettingsNav only exists once it
    // has run.
    const shell = walk(tree).find((el) => el.type === SettingsShell);
    expect((shell?.props as { showNav?: boolean } | undefined)?.showNav).toBe(false);
  });

  it("gives a member the rail, who can open every item on it", async () => {
    pageAuthState.viaPayer = false;
    view.mockResolvedValue(makeView());
    const tree = await AddOnsSettingsPage({ params: Promise.resolve({ orgSlug: "acme" }) });
    const shell = walk(tree).find((el) => el.type === SettingsShell);
    expect((shell?.props as { showNav?: boolean } | undefined)?.showNav).toBe(true);
  });
});
