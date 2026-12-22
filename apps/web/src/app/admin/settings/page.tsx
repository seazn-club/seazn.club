import Link from "@/components/ui/console-link";
import { platformFeeDefault } from "@/lib/platform-settings";
import { requireStaff } from "@/lib/admin";
import { AdminPlatformSettings } from "@/components/admin-platform-settings";
import { AdminDiscountSettings, type DiscountCards } from "@/components/admin-discount-settings";
import { AdminHomePromo } from "@/components/admin-home-promo";
import { DISCOUNT_MONTHS_DEFAULT, DISCOUNT_PRODUCTS } from "@/lib/discount-products";
import { readDiscounts, recentDiscountChanges } from "@/lib/discount-settings";
import { homePromoDefault, homePromoPill, type HomePromoText } from "@/lib/home-promo";
import { readHomePromo } from "@/lib/home-promo-settings";
import { LOCALES, getDictionary, type Locale } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/** Platform settings (spec §5) — any staff member may read this page; every
 *  card on it (the fee, the sale switches, the home page promotion) is written
 *  by a superadmin alone. The API re-checks that on write, so each form takes
 *  `canWrite` and expresses the same split, or a support user is handed a Save
 *  that can only 401. */
export default async function AdminSettingsPage() {
  // Check THEN fetch, in that order and not concurrently. `Promise.all` starts
  // the fee read before the authz check has resolved; nothing escapes today
  // (`requireStaff()` redirects, and the value is discarded on the way out),
  // but it inverts check-then-fetch for no gain — the fee read is a single
  // cached row, not the slow path — and every one of the six sibling admin
  // pages awaits `requireStaff()` first.
  const staff = await requireStaff();
  const fee = await platformFeeDefault();
  // The sale switches: each product's stored setting and its last three changes from the staff log. "Who set it" is the newest
  // log row's actor (`setDiscount` writes the row in the same transaction as the change); a setting with no log row shows no "by".
  const discounts = await readDiscounts();
  const history = await Promise.all(DISCOUNT_PRODUCTS.map((p) => recentDiscountChanges(p, 3)));
  const cards = Object.fromEntries(
    DISCOUNT_PRODUCTS.map((p, i) => [
      p,
      {
        on: discounts[p]?.on ?? false,
        percent: discounts[p]?.percent ?? null,
        // Pro alone has a length. A stored Pro sale with no `months` (written before the field existed) is a one-month sale.
        months: p === "pro" && discounts[p] ? (discounts[p].months ?? DISCOUNT_MONTHS_DEFAULT) : null,
        // A sale that is ON but whose Stripe coupon was found deleted (`couponMissingAt`): buyers see no sale and checkout charges list
        // price, so the card says so. An OFF row keeps the marker but has nothing to act on, so it shows no line.
        couponMissing: Boolean(discounts[p]?.on && discounts[p]?.couponMissingAt),
        changedAt: discounts[p]?.changedAt ?? null,
        actorEmail: history[i][0]?.actorEmail ?? null,
        history: history[i],
      },
    ]),
  ) as DiscountCards;
  const canWrite = staff.staff_role === "superadmin";
  const promo = await readHomePromo();
  const promoDefaults = Object.fromEntries(
    await Promise.all(LOCALES.map(async (l) => [l, homePromoDefault(await getDictionary(l, "marketing"))] as const)),
  ) as Record<Locale, HomePromoText>;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white">Platform settings</h1>
        <p className="text-xs text-slate-500 mt-1">
          No card charge or fee line reads this default any more: the rate is org override → plan
          entitlement (registration.fee_bps), and a plan with no rate refuses checkout.
        </p>
      </div>
      <AdminPlatformSettings initialFeePercent={fee} canWrite={canWrite} />
      <AdminDiscountSettings initial={cards} canWrite={canWrite} />
      <AdminHomePromo
        initial={promo}
        live={LOCALES.some((l) => homePromoPill(promo, l, new Date()) !== null)}
        defaults={promoDefaults}
        canWrite={canWrite}
      />
      <p className="text-xs text-slate-500">
        See what the cut has earned →{" "}
        <Link href="/admin/revenue" className="text-purple-300 hover:text-white">
          Revenue
        </Link>
      </p>
    </div>
  );
}
