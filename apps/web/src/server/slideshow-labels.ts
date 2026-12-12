import "server-only";
// Every user-facing string of the noticeboard <Slideshow> (components/v2/
// slideshow.tsx), resolved on the server in ONE locale and handed to the
// client component as a prop (R10e u1). The public /present kiosk passes the
// org's `default_locale` — the same locale `buildPublicDivisionSlides` builds
// its slides in (N1c) — so a board's chrome and its slides cannot disagree.
//
// A plain object rather than a <DictProvider>: the kiosk tree has no provider,
// and `msgFor` bundles all four `ui` catalogs, which must never reach the
// browser. Kept out of slideshow-data.ts so the organiser pages' tests, which
// mock that module wholesale, keep resolving it.
import { kioskWordsFrom, type KioskWords } from "@/components/kiosk/kiosk-words";
import { PLAY_WORD_KEYS } from "@/components/overlay/designs/clock-goal/labels";
import enPublic from "@/dictionaries/en/public.json";
import esPublic from "@/dictionaries/es/public.json";
import frPublic from "@/dictionaries/fr/public.json";
import nlPublic from "@/dictionaries/nl/public.json";
import { toLocale, type Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { msgFor } from "@/lib/messages-i18n";
import { intlLocaleFor } from "@/lib/public-date-locale";

/** The fixture statuses a slide row names in words. `in_play` is not one: a
 *  live row shows the pulsing `live` chip instead. */
export type SlideshowStatus =
  | "scheduled"
  | "decided"
  | "finalized"
  | "forfeited"
  | "abandoned"
  | "cancelled";

/** The full screen button and the wake note are the hall TV's own words (`public` catalog), so one thing is named once. */
const PUBLIC: Record<Locale, typeof enPublic> = { en: enPublic, es: esPublic, fr: frPublic, nl: nlPublic };

export interface SlideshowLabels {
  kiosk: KioskWords;
  exit: string;
  back: string;
  live: string;
  emptyTitle: string;
  emptyBody: string;
  entrant: string;
  played: string;
  won: string;
  drawn: string;
  lost: string;
  /** W2d follow-up (m8): IIHF's overtime-or-shoot-out wins and losses (RBG:343-344), the public table's letters. */
  otw: string;
  otl: string;
  points: string;
  /** The standings slide's ratio column, shown only when the division's cascade
   *  ranks on `point_ratio` (the normal table's "Pts ratio"). */
  pointRatio: string;
  /** Template: `{round}`. */
  round: string;
  vs: string;
  tbd: string;
  sponsors: string;
  /** Template: `{n}`, the 1-based slide number. */
  slide: string;
  /** Template: `{n}`, the rung number. */
  rung: string;
  final: string;
  winnersBracket: string;
  losersBracket: string;
  grandFinal: string;
  reset: string;
  /** W6 app PR B Task 11 (R24 pick 4): the word on the dashed tile of a grand-final reset that may still be owed. */
  ifNeeded: string;
  qualifier1: string;
  eliminator: string;
  qualifier2: string;
  status: Record<SlideshowStatus, string>;
  /** The card a phone sees instead of the board (C1). */
  phoneCard: KioskPhoneCardLabels;
  /** The `Intl` locale the board's wall clock is written in: the board's own
   *  locale through `intlLocaleFor` (owner ruling 2026-09-16 — English as
   *  en-GB, a 24-hour clock). Not a string to render: without it the clock
   *  fell back to the BROWSER's locale, so an en-US TV read "02:30 PM". */
  clockLocale: string;
}

export function slideshowLabels(locale: string | null | undefined): SlideshowLabels {
  const l = toLocale(locale);
  // No vars: `msgFor` returns the raw template, so `{round}`/`{n}` survive
  // for the client to fill per row.
  const m = (key: Parameters<typeof msgFor>[1]) => msgFor(l, key);
  return {
    kiosk: kioskWordsFrom(PUBLIC[l]),
    exit: m("slideshow.exit"),
    back: m("slideshow.back"),
    live: m("chip.live"),
    emptyTitle: m("slideshow.empty.title"),
    emptyBody: m("slideshow.empty.body"),
    entrant: m("slideshow.col.entrant"),
    played: m("slideshow.col.played"),
    won: m("slideshow.col.won"),
    drawn: m("slideshow.col.drawn"),
    lost: m("slideshow.col.lost"),
    otw: m("slideshow.col.otw"),
    otl: m("slideshow.col.otl"),
    points: m("slideshow.col.points"),
    pointRatio: m("slideshow.col.pointRatio"),
    round: m("slideshow.round"),
    vs: m("schedule.vs"),
    tbd: m("bracket.tbd"),
    sponsors: m("sponsors.title"),
    slide: m("slideshow.slideN"),
    rung: m("slideshow.rung"),
    final: m("bracket.round.final"),
    winnersBracket: m("bracket.winners"),
    losersBracket: m("bracket.losers"),
    grandFinal: m("bracket.grandFinal"),
    reset: m("bracket.reset"),
    ifNeeded: m("fixture.status.ifNeeded"),
    qualifier1: m("bracket.round.qualifier1"),
    eliminator: m("bracket.round.eliminator"),
    qualifier2: m("bracket.round.qualifier2"),
    status: {
      scheduled: m("slideshow.status.scheduled"),
      // "Ended", not "Final": the latter collides with the Final ROUND (F2).
      decided: m("slideshow.status.ended"),
      finalized: m("slideshow.status.ended"),
      forfeited: m("slideshow.status.forfeit"),
      abandoned: m("slideshow.status.abandoned"),
      cancelled: m("slideshow.status.cancelled"),
    },
    phoneCard: {
      title: m("slideshow.phoneCard.title"),
      openLive: m("slideshow.phoneCard.openLive"),
      showBoard: m("slideshow.phoneCard.showBoard"),
    },
    clockLocale: intlLocaleFor(l),
  };
}

/** The card a board shows below the TV cut-off (OWNER RULING C1, 2026-09-15;
 *  `components/public-site/kiosk-phone-card.tsx`), in the board's locale. It
 *  replaced the "made for a TV" banner (N1d d6). The heading names the card's
 *  region, so it needs no label of its own. */
export interface KioskPhoneCardLabels {
  title: string;
  openLive: string;
  showBoard: string;
}

/** The hall TV channel's words: the board's own, and what the channel adds. One thing is named once: "Up next" and the feed's
 *  two states are the court screens' words, the champion words are the public site's. */
export type ChannelWords = SlideshowLabels & {
  /** What the rail calls each scene. */
  scene: Record<"table" | "upnext" | "bracket" | "results" | "live", string>;
  /** Template: `{index}`, `{of}`. */
  liveOf: string;
  champion: string;
  jointWinners: string;
  startsAt: string;
  /** A match with no time or court yet; the desk tells the organiser this very word (`desk.needsYou.unscheduled.sub`). */
  tbc: string;
  /** What the heavy line under a table's qualifying places means. */
  cut: string;
  /** The bracket scene's column headings, the words the waiting sides call the rounds by. Templates: `roundOf` and `losersRound` take `{n}`. */
  rounds: Record<"roundOf" | "quarter" | "semi" | "thirdPlace" | "losersRound" | "winnersFinal" | "losersFinal", string>;
  reconnecting: string;
  offline: string;
  /** The stream overlay's words for a match clock's period, interval and shoot-out, templates left in (`{n}`, `{ordinal}`): the
   *  channel's live scene says what the stream says, from the same entries (the court screens' `tvClockWordsFrom`). */
  clock: Readonly<Record<string, string>>;
};

export function channelWords(locale: Locale): ChannelWords {
  const labels = slideshowLabels(locale);
  const m = (key: Parameters<typeof msgFor>[1]) => msgFor(locale, key);
  const court = PUBLIC[locale];
  return {
    ...labels,
    scene: {
      table: m("slideshow.scene.table"),
      upnext: court["tv.upNext"],
      bracket: m("bracket.title"),
      results: m("slideshow.scene.results"),
      live: labels.live,
    },
    liveOf: m("slideshow.liveOf"),
    champion: court["table.champion"],
    jointWinners: court["title.joint"],
    startsAt: m("slideshow.startsAt"),
    tbc: m("slideshow.tbc"),
    cut: m("slideshow.cut"),
    rounds: {
      roundOf: m("bracket.round.roundOf"),
      quarter: m("bracket.round.quarter"),
      semi: m("bracket.round.semi"),
      thirdPlace: m("bracket.round.thirdPlace"),
      losersRound: m("bracket.round.losersRound"),
      winnersFinal: m("bracket.round.winnersFinal"),
      losersFinal: m("bracket.round.losersFinal"),
    },
    reconnecting: court["tv.reconnecting"],
    offline: court["tv.offline"],
    clock: Object.fromEntries(PLAY_WORD_KEYS.map((k) => [k, t(court, k)])),
  };
}
