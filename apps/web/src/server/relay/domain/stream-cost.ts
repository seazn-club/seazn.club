// server/relay/domain/stream-cost.ts — what one stream costs in Seazn credits, by its path (design 2026-12-06 §6, as amended
// by Q4). PURE. The start decides the cost once, from this table, and stores it on the session; the go-live charges what was
// stored (usecases/stream-sessions/start.ts and apply.ts), so a pass that ends in between changes nothing.
//
// There is no OBS path: Seazn starts no session for OBS (design §6), so nothing would ever ask what one costs.
import type { Mode } from "./session";

/** The kinds of destination a session streams to: V541's kind check. The API declares the same six (api-v1 `StreamTargetKind`;
 *  a domain file imports no schema module, so stream-cost.test.ts holds the two equal). */
export type DestinationKind = "youtube" | "facebook" | "twitch" | "kick" | "custom_rtmp" | "seazn";

/** `own_channel`: the organiser's own channel (YouTube, Facebook, Twitch, Kick, custom RTMP) with the phone drawing the overlay.
 *  `seazn`: Seazn hosts the video. `composed`: Seazn's servers draw the overlay, whatever the destination. */
export type StreamPath = "own_channel" | "seazn" | "composed";

/** Which path each destination kind is on, for a stream whose overlay is drawn on the phone. */
const PATH_OF_KIND: Readonly<Record<DestinationKind, "own_channel" | "seazn">> = {
  youtube: "own_channel", facebook: "own_channel", twitch: "own_channel", kick: "own_channel", custom_rtmp: "own_channel", seazn: "seazn",
};

/** A stream's path. The destination's own cost comes first: a Seazn-hosted stream is `seazn` in either mode, so a composed stream
 *  to Seazn keeps costing what Seazn hosting costs even if the composed row below is ever made free. Any other composed stream is
 *  `composed`. A kind outside V541's six is refused by name: read as an own channel, it could be made free by a pass. */
export function streamPathOf(a: { mode: Mode; targetKind: DestinationKind }): StreamPath {
  const byKind = Object.hasOwn(PATH_OF_KIND, a.targetKind) ? PATH_OF_KIND[a.targetKind] : undefined;
  if (byKind === undefined) throw new RangeError(`streamPathOf: no path for destination kind "${String(a.targetKind)}"`);
  if (byKind === "seazn") return "seazn";
  return a.mode === "composed" ? "composed" : byKind;
}

/** THE table (design §6). One credit covers one match. `waivedBy`: the boolean plan key that makes the path free — only the
 *  Event Pass grants `streaming.own_channel_free` (V577 §2). Composed is one credit on every plan, the pass included (PR 4 D1
 *  ruling 5, owner to confirm): its overlay is drawn on Seazn's servers, which is the cost the design moves off. Flipping a path
 *  is one line here. */
const COST: Readonly<Record<StreamPath, { waivedBy: "own_channel_free" | null }>> = {
  own_channel: { waivedBy: "own_channel_free" },
  seazn: { waivedBy: null },
  composed: { waivedBy: null },
};

export type StreamCostReason = "event_pass" | "per_match";

/** What one destination costs, as the panels show it. */
export type StreamCostShown = { credits: 0 | 1; reason: StreamCostReason };

/** What a stream on `path` costs. `ownChannelFree` is the competition's `streaming.own_channel_free`, read by the caller
 *  (`hasFeature` with the competition, so a live pass answers it). A path outside the table is refused by name, never priced.
 *  `trial`: a quick match's free trial (spec 2026-12-27 §7), free on `seazn` alone. Its reason stays out of `StreamCostReason`,
 *  the reasons the organisers' panels word: no panel ever shows a guest's stream. */
export function streamCost(path: StreamPath, a: { ownChannelFree: boolean; trial?: false }): StreamCostShown;
export function streamCost(path: StreamPath, a: { ownChannelFree: boolean; trial?: boolean }): { credits: 0 | 1; reason: StreamCostReason | "trial" };
export function streamCost(path: StreamPath, a: { ownChannelFree: boolean; trial?: boolean }): { credits: 0 | 1; reason: StreamCostReason | "trial" } {
  const row = Object.hasOwn(COST, path) ? COST[path] : undefined;
  if (row === undefined) throw new RangeError(`streamCost: no cost for path "${String(path)}"`);
  if (a.trial === true && path === "seazn") return { credits: 0, reason: "trial" };
  if (row.waivedBy === "own_channel_free" && a.ownChannelFree) return { credits: 0, reason: "event_pass" };
  return { credits: 1, reason: "per_match" };
}

/** The cost of every destination kind in each mode, for ONE competition (PR 4 D3). The panel's picker and the court sheet are
 *  handed this and read their cell; neither decides a cost, so the rule above stays the only place one is decided. Asked per
 *  mode because the mode a start uses is the caller's (the organiser's Go live names it; the court, auto and phone starts use
 *  the server's own `startModeFor`), and a kind's path can depend on it. */
export type StreamCostTable = Readonly<Record<Mode, Readonly<Record<DestinationKind, StreamCostShown>>>>;

export function streamCostTable(a: { ownChannelFree: boolean }): StreamCostTable {
  const kinds = Object.keys(PATH_OF_KIND) as DestinationKind[];
  const row = (mode: Mode) =>
    Object.fromEntries(kinds.map((targetKind) => [targetKind, streamCost(streamPathOf({ mode, targetKind }), a)])) as Record<DestinationKind, StreamCostShown>;
  return { passthrough: row("passthrough"), composed: row("composed") };
}
