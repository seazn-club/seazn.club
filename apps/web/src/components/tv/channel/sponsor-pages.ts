// The sponsor strip's pages: every sponsor, in order, each given at least the room its name needs on two lines. What does not
// fit beside the others turns up on a later page, so nobody is dropped and no name is cut.
import { twoLineEm } from "../designs/shared/names";
import type { ResolvedSponsor } from "./types";

/** The strip's room for sponsors, in cqw: what is left beside its label and the feed marker (kept free even while the feed is
 *  live, so a late feed reflows nothing). */
const ROOM_CQW = 58;
const GAP_CQW = 2;
const LOGO_CQW = 12;
/** The sheet's size for a sponsor's name. */
const NAME_CQW = 1.8;
const A_PAGE = 6;

export interface PlacedSponsor {
  sponsor: ResolvedSponsor;
  /** The least width it may be drawn in, in cqw. */
  width: number;
}

const widthOf = (sponsor: ResolvedSponsor): number =>
  sponsor.logo !== null ? LOGO_CQW : Math.min(ROOM_CQW, Math.round(twoLineEm(sponsor.name) * NAME_CQW * 100) / 100);

export function sponsorPages(sponsors: readonly ResolvedSponsor[]): PlacedSponsor[][] {
  const pages: PlacedSponsor[][] = [];
  let used = 0;
  for (const sponsor of sponsors) {
    const width = widthOf(sponsor);
    const page = pages[pages.length - 1];
    if (page !== undefined && page.length < A_PAGE && used + GAP_CQW + width <= ROOM_CQW) {
      page.push({ sponsor, width });
      used += GAP_CQW + width;
    } else {
      pages.push([{ sponsor, width }]);
      used = width;
    }
  }
  return pages;
}
