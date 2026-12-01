import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";

/**
 * The demo island's copy. Kept out of chase-demo.tsx because that file is a client module: the page builds the labels
 * on the server and hands the island only the strings it prints.
 */
const L = [
  "pad.label", "pad.format", "pad.batting", "pad.overs", "pad.wide", "pad.out", "pad.undo", "pad.lastNone", "pad.last",
  "mc.label", "mc.live", "mc.ov", "mc.need", "mc.won", "mc.thisOver",
  "table.label", "table.group", "table.p", "table.w", "table.pts",
  "stream.labelSport", "stream.labelStreaming", "stream.channel",
  "stream.state", "stream.soon", "stream.live", "stream.recon", "stream.final",
] as const;
/**
 * The stream tile's words, worded by the REAL overlay's own dictionary (`public`), so the demo says what the stream says:
 * the cricket design's strip, its FOUR / SIX / WICKET banner and out panel, its end-of-over card, and its scene cards
 * (Starting soon, Reconnecting, Stream ended). Each value is a key `cricket-design` itself reads.
 */
export const MOMENTS = {
  "moment.six": "overlay.moment.six",
  "moment.four": "overlay.moment.four",
  "moment.out": "overlay.moment.out",
  "moment.wicket": "overlay.moment.wicket",
  "cx.ov": "overlay.cricket.ov",
  "cx.needFrom": "overlay.cricket.needFrom",
  "cx.rrr": "overlay.cricket.rrr",
  "cx.endOfOver": "overlay.cricket.endOfOver",
  "cx.over": "overlay.cricket.over",
  "cx.runs.one": "overlay.cricket.runs.one",
  "cx.runs.other": "overlay.cricket.runs.other",
  "cx.howBowled": "overlay.cricket.how.bowled",
  "cx.dismissal": "overlay.cricket.dismissal.withBowler",
  "cx.vs": "overlay.slate.vs",
  "cx.startsIn": "overlay.scene.startsIn",
  "cx.hours": "overlay.scene.count.hours",
  "cx.mins": "overlay.scene.count.minutes",
  "cx.secs": "overlay.scene.count.seconds",
  "cx.reconnecting": "overlay.scene.reconnecting.scoreLine",
  "cx.ended": "overlay.scene.ended.title",
  "cx.notFinished": "overlay.scene.matchNotFinished",
} as const;
export type ChaseDemoLabels = Record<(typeof L)[number] | keyof typeof MOMENTS, string>;

export function chaseDemoLabels(dict: Dict, overlay: Dict): ChaseDemoLabels {
  return {
    ...Object.fromEntries(L.map((k) => [k, t(dict, `product.demo.${k}` as never)])),
    ...Object.fromEntries(Object.entries(MOMENTS).map(([k, key]) => [k, t(overlay, key as never)])),
  } as ChaseDemoLabels;
}
