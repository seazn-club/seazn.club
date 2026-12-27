// The quick match page's camera card, mounted (quick match streaming, Task 3): the first read of the stream, on the server, and the strings
// the island needs. The card itself is `components/quick-match/stream-card.tsx`.
//
// Streaming never takes the page down: the page is where a match is scored, so any failure here is no card (null), and a card that has
// nothing to show is not mounted at all. `readGuestStream` has already reported what went wrong; the one other failure, a page that cannot
// tell its own address, is the deployment's.
//
// What crosses to the browser: the state a guest may read, names, words, two links and `routes.quickMatchStream(token)`. The mail link
// names the quick match by its id: a person who reports a video must not send the page's scoring credential to a mailbox.
import type { ReactNode } from "react";
import { DictProvider } from "@/components/i18n/dict-provider";
import { seaznVideoLabels } from "@/components/public-site/match-centre/seazn-video-labels";
import { streamMatchWords, upNextOf, type QuickMatchCopy } from "@/components/quick-match/home";
import { startHrefForSport } from "@/components/quick-match/register-season-link";
import { QuickMatchStreamCard } from "@/components/quick-match/stream-card";
import { baseUrlFromHeaders } from "@/lib/base-url";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { pickDictPrefixes } from "@/lib/i18n-subset";
import { QUICK_MATCH_STREAM_MINUTES } from "@/lib/quick-match-constants";
import { streamCardView } from "@/lib/quick-match-stream-view";
import { routes } from "@/lib/routes";
import { siteSupportEmail } from "@/lib/site-origin";
import type { QuickMatchHome } from "@/server/usecases/quick-match-home";
import { readGuestStream, type GuestStream } from "@/server/usecases/quick-match-stream";
import { streamMonthlyRateByPlan } from "@/server/usecases/stream-credits";
import { defaultDeps } from "@/server/usecases/stream-sessions";

/** The card's own words, the QR code's, and the Stop question the organiser's panel already asks. */
const DICT_PREFIXES = ["quickMatch.stream.", "qr.", "stream.phone.stop.", "stream.phone.qr.alt"] as const;

/** "1 hour", written here so the server's words and the browser's are the same. */
function lengthOf(minutes: number, locale: Locale): string {
  const whole = minutes % 60 === 0;
  return new Intl.NumberFormat(locale, { style: "unit", unit: whole ? "hour" : "minute", unitDisplay: "long" }).format(whole ? minutes / 60 : minutes);
}

async function firstRead(home: QuickMatchHome, upNext: string | null): Promise<GuestStream | null> {
  try {
    const deps = defaultDeps(await baseUrlFromHeaders());
    return await readGuestStream(home.row, upNext, () => deps);
  } catch {
    return null;
  }
}

/** The Seazn credits a Community club is given each month; null when there are none to name. */
async function communityCredits(): Promise<number | null> {
  const rate = await streamMonthlyRateByPlan(["community"]).then((byPlan) => byPlan.get("community"), () => undefined);
  return rate || null;
}

export async function quickMatchStreamSlot({ home, token, copy, ui, pub }: {
  home: QuickMatchHome;
  token: string;
  copy: QuickMatchCopy;
  ui: Dict;
  pub: Dict;
}): Promise<ReactNode> {
  const upNext = upNextOf(home)?.id ?? null;
  const [stream, credits] = await Promise.all([firstRead(home, upNext), communityCredits()]);
  if (stream === null || streamCardView({ stream, upNext, setupOpen: false }).step === "hidden") return null;
  return (
    <DictProvider dict={pickDictPrefixes(ui, DICT_PREFIXES)} locale={copy.locale}>
      <QuickMatchStreamCard
        base={routes.quickMatchStream(token) as `/q/${string}`}
        initial={stream}
        upNext={upNext}
        matches={streamMatchWords(home, copy, [upNext, stream.active?.fixtureId, stream.videoFixtureId])}
        duration={lengthOf(QUICK_MATCH_STREAM_MINUTES, copy.locale)}
        credits={credits}
        createHref={startHrefForSport(copy.locale, home.sport.key, "home-stream")}
        reportHref={`mailto:${siteSupportEmail()}?subject=${encodeURIComponent(copy.t("quickMatch.stream.reportSubject", { id: home.row.id }))}`}
        videoLabels={seaznVideoLabels(pub)}
      />
    </DictProvider>
  );
}
