// lib/stream-packs-on-sale.ts — the Seazn-credit packs an OFFER may show (plan-limits A3). Every tile list and "Buy more" link reads
// this, never STREAM_CREDIT_PACKS directly, so a pack switched off in config/on-sale.json disappears from every screen while
// `/api/billing/relay-checkout` refuses it. A separate module because the catalogue itself (lib/stream-credit-packs.ts) is imported
// by scripts/stripe-sync.ts, which cannot resolve an `@/` import (see its header), and a catalogue is a fact, not an offer.
import { onSale } from "@/lib/on-sale";
import { STREAM_CREDIT_PACKS, type StreamCreditPack } from "@/lib/stream-credit-packs";

/** The packs on sale, in catalogue order. Empty when every pack is off: callers render NO block (no heading over nothing). */
export function streamPacksOnSale(): readonly StreamCreditPack[] {
  return STREAM_CREDIT_PACKS.filter((pack) => onSale(`stream_pack_${pack.size}`));
}
