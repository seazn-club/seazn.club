// server/relay/seazn-offerable.ts — may Seazn-hosted be offered or started on this deployment NOW? (plan-limits A3)
//
// The deployment's flag (`SEAZN_HOSTED_LIVE`, config.ts) AND the on-sale switch (`seazn_hosted`, config/on-sale.json): the ONE answer for
// every reader of "is Seazn on offer" — the Streaming list and card, the fixture's default pick, and the pick's and the start's refusal.
//
// It gates only NEW picks and starts. A live Seazn session never asks it, so it keeps running and Stop still works, and a replay stays
// playable (neither reads this). Its own module, not a line in config.ts: config.ts is imported by scripts/smoke, which cannot resolve
// an `@/` import, and the page and the usecases that read this one must not have to import a usecase to reach a flag.
import { onSale } from "@/lib/on-sale";
import { seaznHostedLive } from "./config";

export function seaznOfferable(env: Record<string, string | undefined> = process.env): boolean {
  return seaznHostedLive(env) && onSale("seazn_hosted");
}
