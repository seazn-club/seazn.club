// `/watch/<code>`: a quick match's video, and nothing else of it (quick match streaming, the watch link; spec
// docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12). The people who play hand this address to those they choose, who can
// watch and cannot score: nothing on this page, in its data or behind its doors leads to the quick match.
//
// WHAT REACHES THE BROWSER: the code, which is in the address already, and a `WatchedStream` (the step, the match's id and its two names). Never the
// home token, the quick match's id, or the row (`resolveWatchCode` does not read it). app/watch/[code]/__tests__/watch-page.test.tsx renders
// it and looks for each.
//
// A GET WRITES NOTHING and asks the video provider nothing: the code was made with the match (V611), and the state is the stored one
// (`storedWatchedStream`). The open page's own reads are what move a stream along.
//
// ONE ANSWER FOR A LINK THAT OPENS NOTHING, a page like any other: a code never made, one that is no code and one whose match was deleted
// or has run out read the same, so the address tells nobody which matches exist. Never cached, never indexed; the viewer's language as
// `/q/<token>` picks it. What a chat app shows for the link names no players, and is the same for every code: it is made without looking.
import type { Metadata } from "next";
import { DictProvider } from "@/components/i18n/dict-provider";
import { HtmlLang } from "@/components/i18n/html-lang";
import { seaznVideoLabels } from "@/components/public-site/match-centre/seazn-video-labels";
import { QuickMatchWatchPage, watchGone } from "@/components/quick-match/watch-page";
import { QuickMatchWatch } from "@/components/quick-match/watch-view";
import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";
import { pickDictPrefixes } from "@/lib/i18n-subset";
import { videoReportHref } from "@/lib/quick-match-report";
import type { WatchedStream } from "@/lib/quick-match-watch";
import { resolveLocale } from "@/lib/resolve-locale";
import { routes } from "@/lib/routes";
import { resolveWatchCode, storedWatchedStream } from "@/server/usecases/quick-match-watch";

export const dynamic = "force-dynamic";

const DICT_PREFIXES = [
  "quickMatch.watch.", "quickMatch.stream.live.title", "quickMatch.stream.replay.untitled", "quickMatch.stream.preparing.", "quickMatch.stream.report",
  "quickMatch.home.versus",
] as const;

/** Before the first read that works: the open page asks again within seconds, and shows what there is. */
const NOT_READ_YET: WatchedStream = { step: "waiting", match: null, earlier: false, replays: [] };

export async function generateMetadata(): Promise<Metadata> {
  const ui = await getDictionary(await resolveLocale(), "ui");
  const title = t(ui, "quickMatch.watch.meta.title");
  const description = t(ui, "quickMatch.watch.meta.description");
  return {
    title: { absolute: title },
    description,
    robots: { index: false, follow: false },
    // A page's own `openGraph` replaces the site's whole, its picture included, so the site's card is named again.
    openGraph: { type: "website", siteName: "Seazn Sports", title, description, images: [{ url: "/opengraph-image", width: 1200, height: 630, type: "image/png", alt: title }] },
  };
}

export default async function QuickMatchWatchRoute({ params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.trim();
  const locale = await resolveLocale();
  const [ui, pub, qm] = await Promise.all([getDictionary(locale, "ui"), getDictionary(locale, "public"), resolveWatchCode(code)]);
  return (
    <>
      <HtmlLang lang={locale} />
      <QuickMatchWatchPage>
        {qm === null ? (
          watchGone(t(ui, "quickMatch.watch.gone.title"), t(ui, "quickMatch.watch.gone.body"))
        ) : (
          <DictProvider dict={pickDictPrefixes(ui, DICT_PREFIXES)} locale={locale}>
            <QuickMatchWatch
              base={routes.quickMatchWatchStream(code) as `/watch/${string}`}
              initial={await storedWatchedStream(qm, new Date()).catch(() => NOT_READ_YET)}
              reportHref={videoReportHref(code, (key) => t(ui, key))}
              videoLabels={seaznVideoLabels(pub)}
            />
          </DictProvider>
        )}
      </QuickMatchWatchPage>
    </>
  );
}
