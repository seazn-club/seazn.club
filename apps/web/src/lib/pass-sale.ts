import "server-only";
import { activeDiscounts } from "@/lib/discount-read";
import { captureError } from "@/lib/sentry";
import { log } from "@/server/logger";

// The Event Pass's sale as a server page hands it to a surface (discount switch spec 2026-12-13, Task 3c).
//
// Every server page that quotes the pass's price (the competition layout for its gates, the organisation's card menu, the competition header
// and settings, the upgrade page, the billing page) reads the sale through this ONE function and passes the number down. None of them decides
// what "on sale" means or how a failed read behaves. The read is `activeDiscounts` from `@/lib/discount-read`, the buyer side of the setting:
// never `@/lib/discount-settings`, the writer, which pulls the admin module.
//
// A DISPLAY read fails soft, like the pricing page's: a setting that cannot be read is "no sale", so the surface shows the list price and the
// page still renders. The fault is logged and reported (as the checkout's own read reports it), so a store that is down is seen. The display
// read and the checkout's read (`saleCouponId`) are independent: this one only draws a page, and the pass checkout reads the setting again
// at the click, so the buyer is charged what the setting says THEN. A page drawn before a switch flipped can therefore show a price the
// checkout no longer charges, in either direction; the upgrade page, where the buyer commits, reads it fresh on each visit.

/** The sale percent on the Event Pass (5 to 90), or `null` when the pass is not on sale or the setting could not be read. */
export async function passSalePercent(): Promise<number | null> {
  try {
    return (await activeDiscounts()).event_pass?.percent ?? null;
  } catch (err) {
    log.error({ err }, "discount: reading the Event Pass sale failed; the surface shows the list price");
    captureError(err, { route: "discount/pass-sale.read" });
    return null;
  }
}
