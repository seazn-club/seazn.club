import "server-only";
import { activeDiscounts } from "@/lib/discount-read";
import { captureError } from "@/lib/sentry";
import { log } from "@/server/logger";

// The Seazn credit packs' sale as a server page hands it to a tile (discount switch spec 2026-12-13, Task 3b).
//
// Four pages mount a credit tile: the fixture page (through `loadStreamPanelContext`), Settings → Credits, the division page's Online
// Chess receipt and Match Day's pay-and-open receipt. Each reads the sale through this ONE function and passes the number down as a
// prop, so none of them decides what "on sale" means or how a failed read behaves. The read is `activeDiscounts` from
// `@/lib/discount-read`, the buyer side of the setting: never `@/lib/discount-settings`, the writer, which pulls the admin module.
//
// A DISPLAY read fails soft, like the pricing page's: a setting that cannot be read is "no sale", so the tile shows the list price and
// the page still renders. The fault is logged and reported (as the checkout's own read reports it), so a store that is down is seen. The
// display read and the checkout's read (`saleCouponId`) are independent: this one only draws a page, and the checkout reads the setting
// again at the click, so the buyer is charged what the setting says THEN. A page drawn before a switch flipped can therefore show a
// price the checkout no longer charges, in either direction; the buyer sees the real figure in the checkout itself.

/** The sale percent on the Seazn credit packs (5 to 90), or `null` when the packs are not on sale or the setting could not be read. */
export async function streamPackSalePercent(): Promise<number | null> {
  try {
    return (await activeDiscounts()).stream_credit_packs?.percent ?? null;
  } catch (err) {
    log.error({ err }, "discount: reading the Seazn credit pack sale failed; the tiles show the list price");
    captureError(err, { route: "discount/stream-pack-sale.read" });
    return null;
  }
}
