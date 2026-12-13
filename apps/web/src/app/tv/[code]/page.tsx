// `/tv/{code}`: a hall TV screen (hall TV court screens, Task 7; spec §5.3, §5.4, §6b). A TV types a code and gets a full-screen board,
// with no login: the code IS the credential, so this page is a door anyone can knock on and answers accordingly.
//
// WHAT IT DOES. It reads the screen's first paint on the server through the same door as the poll (`tvPage`, which limits the visit per
// client and reads nothing when it is over), and mounts the client shell with it (`TvScreen`), which keeps the screen current. The words
// are loaded here, in the screen's locale, and handed down as plain strings: no dictionary ships to a TV.
//
//   a code that opens nothing -> 404 (`app/tv/not-found.tsx`): unknown, malformed, revoked, replaced and archived are one answer.
//   a lowercase code          -> its uppercase address, with no lookup (a TV's keyboard types lowercase; the redirect says nothing
//                                about whether the code exists, so it is no oracle).
//   a wall's code             -> the competition's court wall (`WallScreen`): every court, no QR, the sponsor strip.
//   a slideshow's code        -> the competition's channel (`ChannelScreen`): the ticked divisions' tables, up next, brackets and results
//                                in turn, a live match between them; no QR anywhere and no scoring link. Its first paint is the reader's
//                                own data, in the language `?lang=` asks for (else the organisation's), and every poll asks in it too.
//   a visit over its budget   -> a screen anyway (the neutral "unavailable" one, none of the org's data) that reads again on its own
//                                slow cadence, so a screen that was only too eager comes back to its board with no reload.
//
// NEVER CACHED, NEVER INDEXED. `force-dynamic` (the page is per code and per second), `robots` noindex and `referrer: no-referrer`
// here, and the same three as response headers in next.config.js (`/tv/:path*`): the address is the credential.
//
// THE CREDENTIAL IN THE PAGE. The code and the scoring path are props of the client shell (it polls with the one and draws the other as
// a QR), never text, an attribute or a title; the QR symbol carries the link and sits in a `ph-no-capture` slot.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { HtmlLang } from "@/components/i18n/html-lang";
import { kioskWordsFrom } from "@/components/kiosk/kiosk-words";
import { tvClockWordsFrom, tvLabelsFrom, tvReplacedLabelsFrom, tvWallWordsFrom } from "@/components/tv/core/tv-labels";
import { TvScreen } from "@/components/tv/core/tv-screen";
import { WallScreen } from "@/components/tv/core/wall-screen";
import { ChannelScreen } from "@/components/tv/channel/channel-screen";
import { baseUrlFromHeaders } from "@/lib/base-url";
import { getDictionary } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { routes } from "@/lib/routes";
import { channelWords } from "@/server/slideshow-labels";
import { unavailableCourtView } from "@/server/tv/court-view";
import { isTvCodeShape } from "@/server/tv/links";
import { tvPage } from "@/server/tv/tv-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Seazn",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type SearchParams = Record<string, string | string[] | undefined>;

/** `?lang=` as one string, or undefined (a repeated parameter is the first). */
const langOf = (searchParams: SearchParams): string | undefined => {
  const raw = searchParams["lang"];
  return Array.isArray(raw) ? raw[0] : raw;
};

export default async function TvScreenPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SearchParams> }) {
  const { code } = await params;
  const lang = langOf(await searchParams);

  // A code typed in lowercase: only its shape is looked at, never the code itself.
  const upper = code.toUpperCase();
  if (upper !== code && isTvCodeShape(upper)) redirect(`${routes.tv(upper)}${lang !== undefined && hasLocale(lang) ? `?lang=${lang}` : ""}`);

  const page = await tvPage(await headers(), code, { lang });
  if (page.kind === "unavailable") notFound();

  const dict = await getDictionary(page.locale, "public");
  if (page.kind === "slideshow") {
    const words = channelWords(page.locale);
    return (
      <>
        <HtmlLang lang={page.locale} />
        <ChannelScreen
          data={page.data}
          // The read is the server's own and uncached, so the running time counts on its clock; push only where the organisation has it.
          feed={{ kind: "tv", code, realtime: page.realtime, serverTime: page.serverTime, lang: page.locale }}
          words={words}
          tvLabels={tvLabelsFrom(dict)}
          replacedLabels={tvReplacedLabelsFrom(dict)}
          clockLocale={words.clockLocale}
          chrome={kioskWordsFrom(dict)}
          backHref={null}
          matchTime
        />
      </>
    );
  }
  if (page.kind === "wall") {
    return (
      <>
        <HtmlLang lang={page.locale} />
        <WallScreen
          code={code}
          init={{ view: page.view, serverTime: page.serverTime }}
          realtime={page.view.realtime}
          locale={page.locale}
          labels={tvLabelsFrom(dict)}
          replacedLabels={tvReplacedLabelsFrom(dict)}
          words={tvWallWordsFrom(dict)}
          chrome={kioskWordsFrom(dict)}
        />
      </>
    );
  }
  const init =
    page.kind === "court"
      ? { view: page.view, scoring: page.scoring, serverTime: page.serverTime }
      : { view: unavailableCourtView(), scoring: null, serverTime: page.serverTime };
  return (
    <>
      <HtmlLang lang={page.locale} />
      <TvScreen
        code={code}
        init={init}
        realtime={page.kind === "court" && page.view.realtime}
        origin={await baseUrlFromHeaders()}
        locale={page.locale}
        labels={tvLabelsFrom(dict)}
        replacedLabels={tvReplacedLabelsFrom(dict)}
        clockWords={tvClockWordsFrom(dict)}
        chrome={kioskWordsFrom(dict)}
      />
    </>
  );
}
