export const dynamic = "force-dynamic";
// Add-ons — its own Settings tab (v17 gap #293, SPEC-6 §A5).
//
// TODAY THIS TAB HOLDS ONE ROW: extra organisations. SPEC-6 §A5 also draws a
// seat picker and a size-pack list, and neither has ever had a UI — both have
// been API-only since they shipped. Building them is not #293's job; the route
// and nav are plural so they land here later without a rename, and there are
// deliberately no "coming soon" placeholders standing in for them.
//
// Member-visible like Credits and Billing (an org owner inside a group they do
// not pay for should still see what the bill covers). READ-ONLY: extra organisation places
// are arranged by our team, so the tab states how many the bill holds and links
// to the contact page — the same to every viewer, payer or member. The bill-full
// line on the Billing tab (`billing.group.atCapAddOn`) names this tab as
// "Settings → Add-ons", so routes.addOns and that sentence move together.
import { requireBillingPage } from "@/server/page-auth";
import { getAddOnsTab } from "@/server/usecases/add-ons-tab";
import { resolveLocale } from "@/lib/resolve-locale";
import { getDictionary, plural, t } from "@/lib/i18n";
import { contactHref } from "@/lib/contact";
import { Tip } from "@/components/ui/tip";
import { SettingsShell, navContext } from "../_components/settings-nav";

export default async function AddOnsSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { org, viaPayer } = await requireBillingPage(orgSlug, {
    tail: "/settings/add-ons",
  });
  const locale = await resolveLocale();
  const dict = await getDictionary(locale, "ui");
  // The rail's plan + credit-balance header. Skipped for a payer who is not a
  // member: they get no rail at all (see SettingsShell.showNav), so the two
  // reads would be paid for nothing.
  const navCtx = viaPayer ? null : await navContext(org.id);
  const view = await getAddOnsTab(org.id);

  // ONE capacity number on this page, and it is the one the customer bought
  // (`purchasedCapacity`). The resolver's admission cap is allowed to degrade
  // during dunning; a receipt is not. The degradation is said in words below
  // instead, so the page never shows two caps that disagree.
  //
  // `plural()`, not `t()`, on BOTH halves (W8 F2, then F16 for this one). A
  // group that has never added a second organisation is the commonest one
  // there is, and a flat key reads "Using 1 organisations on this bill" — and
  // a Community group's cap is 1 (plan_entitlements orgs.max_owned), so the
  // ordinary Community rendering hit this too: "Using 1 of 1 organisations".
  //
  // The form is chosen by the COUNT, so in every locale the noun stands next
  // to the count it agrees with:
  // "Using 1 of 7 organisation" chose the noun by the count while it stood
  // next to the cap. French already read "1 organisation utilisée sur 7"; en,
  // es and nl were reworded to that shape ("Using 1 organisation out of 7").
  const capSummary =
    view.orgCap === null
      ? plural(dict, "addOns.cap.summaryUnlimited", view.liveOrgCount, locale)
      : plural(dict, "addOns.cap.summary", view.liveOrgCount, locale, { cap: view.orgCap });

  return (
    <SettingsShell orgSlug={orgSlug} context={navCtx} active="add-ons" dict={dict} showNav={!viaPayer}>
      {/* No "back to Settings" link here any more. It existed because this page
      had no navigation of its own — #190 removed it as duplication, it was
      reported missing twice, and it came back. The rail beside it now goes
      everywhere the link went and marks where you are, so the link is the
      duplication #190 thought it was. A payer who is not a member has no rail,
      and had no link either (v17 gap #333): the Settings index is member-gated
      and would 404 on them. */}
      <div className="mb-1 flex items-center gap-2">
        <h1 className="page-title">{t(dict, "settings.nav.addOns")}</h1>
        <Tip id="billing.addons.extra-org" small />
      </div>
      <p className="mb-6 text-sm text-slate-600">{t(dict, "addOns.intro")}</p>

      <p className="mb-4 text-sm font-medium text-slate-700">{capSummary}</p>

      {view.capReduced && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {t(dict, "addOns.capReduced")}
        </p>
      )}

      {/* UNLIMITED FIRST, and the order is half the fix (W8 F1). A plan whose
          `orgs.max_owned` is NULL holds no places either — there is nothing to
          add to a group that already has no ceiling — so it ALSO fails
          `addonAvailable`, and behind the community arm this branch would never
          be reached.

          BOTH CLAUSES, and the second one is the other half. `orgCap === null`
          alone is NOT "the plan is unlimited": `purchasedCapacity`
          (lib/billing-group.ts) answers null for a staff `int_value = null`
          override on a PRO group too (add-ons-tab.test.ts seeds exactly that),
          and that group may still be billed for places it holds. */}
      {view.orgCap === null && !view.addonAvailable ? (
        <p className="rounded-xl border border-purple-100 bg-purple-50/50 p-4 text-sm text-slate-600">
          {t(dict, "addOns.unlimitedNotice")}
        </p>
      ) : !view.addonAvailable ? (
        <p className="rounded-xl border border-purple-100 bg-purple-50/50 p-4 text-sm text-slate-600">
          {t(dict, "addOns.communityNotice")}
        </p>
      ) : !view.hasLiveSubscription ? (
        <p className="rounded-xl border border-purple-100 bg-purple-50/50 p-4 text-sm text-slate-600">
          {t(dict, "addOns.noLiveSubscription")}
        </p>
      ) : (
        <div className="space-y-2 rounded-xl border border-purple-100 bg-purple-50/50 p-4 text-sm text-slate-600">
          <p>{t(dict, "addOns.extraOrgs.staffOnly", { n: view.extraOrgCount })}</p>
          {/* A plain anchor, not the console Link: the contact page is a
              marketing page outside the console, so a full navigation is the
              right one (the upgrade gate's contact link does the same). */}
          <a
            href={contactHref("more-orgs")}
            className="inline-flex font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800 hover:decoration-purple-500"
          >
            {t(dict, "upgrade.contactUs")}
          </a>
        </div>
      )}
    </SettingsShell>
  );
}
