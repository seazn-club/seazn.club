import "server-only";
// server/stream-costs.ts — what each streaming destination costs in Seazn credits, for ONE competition (PR 4 D3).
//
// The cost is decided in one place, `relay/domain/stream-cost.ts`, and the start stores it on the session. This is the READ side
// the screens use: one `streaming.own_channel_free` read for the competition (a live Event Pass answers it; the plan alone never
// does), turned into the table of every destination kind in every mode. The Phone tab's picker and the Match Day court sheet are
// handed the table and read their own cell, so no component decides a cost.
import { hasFeature } from "@/lib/entitlements";
import { streamCostTable, type StreamCostTable } from "@/server/relay/domain/stream-cost";

export async function streamCostsFor(orgId: string, competitionId: string): Promise<StreamCostTable> {
  return streamCostTable({ ownChannelFree: await hasFeature(orgId, "streaming.own_channel_free", competitionId) });
}
