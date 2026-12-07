// What a hall TV is sent for a code that opens nothing (hall TV court screens, Task 7): the board's own "unavailable" screen, in English
// (a 404 has no organisation to take a language from, and a code that opens nothing must tell nothing). A 404 status and a neutral
// screen: unknown, malformed, revoked, replaced and archived codes are all this one page, so nothing tells them apart.
//
// No live feed and no chrome: a code that opens nothing never will (a screen that WAS a board and lost its link is told by the page's
// own live feed, `replaced`; this page is only for a screen that arrives at a dead address).
import { buildTvFrame } from "@/components/tv/core/build-tv-frame";
import { tvLabelsFrom } from "@/components/tv/core/tv-labels";
import { TvStage } from "@/components/tv/core/tv-stage";
import { getDictionary } from "@/lib/i18n";
import { DEFAULT_LOCALE } from "@/lib/i18n-constants";
import { unavailableCourtView } from "@/server/tv/court-view";

export default async function TvNotFound() {
  const labels = tvLabelsFrom(await getDictionary(DEFAULT_LOCALE, "public"));
  const frame = buildTvFrame(unavailableCourtView(), { health: "live" }, { scoringQr: null }, { labels, locale: DEFAULT_LOCALE });
  return (
    <main lang={DEFAULT_LOCALE} className="tv-screen" data-testid="tv-not-found">
      <TvStage frame={frame} />
    </main>
  );
}
