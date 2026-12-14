import "server-only";
import { activeDiscounts } from "@/lib/discount-read";
import { log } from "@/server/logger";

// The Seazn credit packs' sale as a server page hands it to a tile (discount switch spec 2026-12-13, Task 3b).
//
// Four pages mount a credit tile: the fixture page (through `loadStreamPanelContext`), Settings → Credits, the division page's Online
// Chess receipt and Match Day's pay-and-open receipt. Each reads the sale through this ONE function and passes the number down as a
// prop, so none of them decides what "on sale" means or how a failed read behaves. The read is `activeDiscounts` from
// `@/lib/discount-read`, the buyer side of the setting: never `@/lib/discount-settings`, the writer, which pulls the admin module.
//
// A DISPLAY read fails soft, like the pricing page's: a setting that cannot be read is "no sale", so the tile shows the list price and
// the page still renders. That is safe in both directions because the checkout reads the setting again at the click (`saleCouponId`),
// so the buyer is charged by what the setting says THEN, not by what this page drew.

/** The sale percent on the Seazn credit packs (5 to 90), or `null` when the packs are not on sale or the setting could not be read. */
export async function streamPackSalePercent(): Promise<number | null> {
  try {
    return (await activeDiscounts()).stream_credit_packs?.percent ?? null;
  } catch (err) {
    log.error({ err }, "discount: reading the Seazn credit pack sale failed; the tiles show the list price");
    return null;
  }
}
