"use client";

// Full-screen noticeboard slideshow: rotates slides every 9 s. Data refresh
// is entitlement-split (doc 09 §4 pattern, same as live-score): Pro orgs
// subscribe to `division:{id}` realtime broadcasts and refresh on push;
// everyone else (and any subscription failure) falls back to 45 s polling.
// Since realtime push nudges (Task 13, spec §4.2) the topics are PRIVATE: the
// competition's division door (`lib/division-realtime-auth.ts`) sets its token
// on the division family's client first, and a refused door means the poll.
// Escape returns to `backHref`: the console on an organiser board, the public
// division or competition page on the /present kiosk.
//
// Visual system: "courtside" broadcast package, same as the public pages —
// the whole board is the dark court slab, themeable per org via the --ps-*
// vars (Pro dashboard.branding passes themeStyle from the page), scoreboard
// type (Barlow Condensed via the slideshow layout), an accent keel under the
// masthead, and scorebug strips sized for a TV across the hall.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import Link from "@/components/ui/console-link";
import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { KioskPhoneGate } from "@/components/public-site/kiosk-phone-card";
import { KioskControls, useIdleReveal } from "@/components/kiosk/kiosk-controls";
import type { KioskWords } from "@/components/kiosk/kiosk-words";
import type { BracketSlideFixture, FixtureSlideItem, Slide, StandingsSlideColumn } from "@/server/slideshow-data";
import { FitToHeight, FitToWidth } from "@/components/v2/fit-to-width";
import { LineCells, NodeLines, ScoreTag, ScoreWords, SideName, nameWidthEm, nodeWidth, scoreTracks, treeColumns, type ScoreTracks, type TreeColumn } from "@/components/v2/slideshow-score";
import { slideAt, stepFor } from "@/components/v2/slideshow-rotation";
// Type-only: every string on the board arrives resolved in ONE locale as the
// `labels` prop (R10e u1). The page builds it on the server
// (`slideshowLabels`), so no catalog ships to the browser and there is no
// English left in this file. Per-slide text (titles, side names and, on the
// public kiosk, each row's round name — N1d d4) arrives on the slides.
import type { SlideshowLabels } from "@/server/slideshow-labels";
import { acquireDivisionRealtime, type DivisionRealtimeSession } from "@/lib/division-realtime-auth";
// Leaf import, not the barrel — see bracket-panel.tsx's comment: the barrel
// used to drag `build.ts` -> `placement-client.ts` -> `@grpc/grpc-js` (Node-only)
// into this client component's browser bundle and break `next build` outright
// (the client now lives in `@seazn/scheduler`; the leaf still avoids the solver).
import {
  doubleElimBracket,
  lbRowUnit,
  pagePlayoffBracket,
  rowCenter,
  twoSidedBracket,
} from "@seazn/engine/scheduling/bracket-layout";

const SLIDE_MS = 9000;
/** The board's refresh with no push. */
export const SLIDESHOW_POLL_MS = 45_000;
/** The safety net once push is live. Five minutes until realtime push nudges (spec §4.3, D-a): a kiosk left on a
 *  topic that has gone silent is now at most a minute behind, not five. */
export const SLIDESHOW_SUBSCRIBED_POLL_MS = 60_000;

/**
 * The board's wall clock, "14:30", in the board's locale (`labels.clockLocale`,
 * owner ruling 2026-09-16). The zone is the SCREEN's — a clock on a TV at the
 * ground — so production passes none; `timeZone` exists so a test can pin one,
 * because a vitest worker ignores a TZ mutation.
 */
export function clockText(now: Date, clockLocale: string, timeZone?: string): string {
  return now.toLocaleTimeString(clockLocale, { hour: "2-digit", minute: "2-digit", timeZone });
}

/** Fill a label template's `{name}` placeholder: templates arrive unfilled. */
const fill = (template: string, name: string, value: number): string =>
  template.replace(`{${name}}`, String(value));

// The standings slide's columns: #, entrant, P W D L, Pts. A division that ranks
// on `point_ratio` gets its "Pts ratio" as one more FIXED track after Pts (the
// normal table's order), so the entrant stays the only track that takes free
// space. Whole class strings, so Tailwind's scanner sees them.
const STANDINGS_COLS = "grid-cols-[4rem_minmax(0,1fr)_repeat(4,4rem)_7rem]";
const STANDINGS_COLS_WITH_RATIO = "grid-cols-[4rem_minmax(0,1fr)_repeat(4,4rem)_7rem_6rem]";
// W2d follow-up (final review m8): a table that splits its results (IIHF's
// P W OTW OTL D L, RBG:343-344) has six count tracks from `lg`; below it — a
// phone that asked for the board — only P and Pts stay, the public table's
// phone set for a split table, since six counts leave a 768px board's entrant
// no room (slideshow-tv-rows.test.tsx prices it). The builder marks which
// columns stay (`compact`); these are the tracks that leaves.
const SPLIT_COLS = "grid-cols-[4rem_minmax(0,1fr)_4rem_7rem] lg:grid-cols-[4rem_minmax(0,1fr)_repeat(6,4rem)_7rem]";
// Export review I2 (2026-10-28, round 2): the board's D is the public table's — a
// table with no draw on it prints P W L (with its "Pts ratio" when it ranks on one),
// and IIHF's split P W OTW OTL L. Same tracks, one count fewer.
const NO_DRAW_COLS = "grid-cols-[4rem_minmax(0,1fr)_repeat(3,4rem)_7rem]";
const NO_DRAW_COLS_WITH_RATIO = "grid-cols-[4rem_minmax(0,1fr)_repeat(3,4rem)_7rem_6rem]";
const SPLIT_NO_DRAW_COLS = "grid-cols-[4rem_minmax(0,1fr)_4rem_7rem] lg:grid-cols-[4rem_minmax(0,1fr)_repeat(5,4rem)_7rem]";

// W3 app-B T9 (ST-G21): a Swiss slide's tie-break columns (Buchholz Cut-1, Buchholz, Opp diff - at most two) are fixed tracks after
// Pts and the ratio, from `2xl` (1536px) up - owner ruling 2026-11-03: the board is a TV surface, and a 1920 TV is the screen
// that has the room. 9rem each: the widest header any locale prints (the Buchholz notation, and Dutch "Saldo tegenst.") is 138px
// at the header's own size and tracking, so it stays on one line (slideshow-tv-rows.test.tsx prices it). Below `2xl` they fold
// (`max-2xl:hidden`) and the template is the one the slide had without them, so 1280, 1024 and 768 are exactly the board they
// were: two 9rem tracks cost the entrant 288px, which at 1280 cut names to 140-224px on every Swiss shape (T9 review I1). From
// `2xl` the slide is also wider (`2xl:max-w-[100rem]`, K-2), so the entrant keeps 344px (IIHF) to 596px at 1536. The tracks
// are whole class strings, for Tailwind's scanner.
/** The slide's grid template, keyed by its result columns and the columns still shown below `lg`. A shape with no
 *  template is refused rather than drawn misaligned: the builder's columns are the public table's declaration, which
 *  makes exactly these four — with a draw on the table and without, split and not (swept for every sport in
 *  slideshow-point-ratio.test.ts). The split has no ratio template:
 *  a table splits only when OT pays apart (IIHF ice hockey), and the cascade refuses `point_ratio` for every such sport
 *  — none records points won and lost (standings-view-w2d.test.ts proves it for every sport and declared cfg). So a
 *  split slide with a ratio is refused by name, not drawn. Each holds a template for 0, 1 and 2 tie-break columns
 *  (index = the count; a slide never carries more, `SLIDE_TIEBREAK_MAX`). */
const STANDINGS_TEMPLATES: Readonly<Record<string, { plain: readonly string[]; ratio?: readonly string[] }>> = {
  "4/4": {
    plain: [
      STANDINGS_COLS,
      `${STANDINGS_COLS} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(4,4rem)_7rem_9rem]`,
      `${STANDINGS_COLS} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(4,4rem)_7rem_9rem_9rem]`,
    ],
    ratio: [
      STANDINGS_COLS_WITH_RATIO,
      `${STANDINGS_COLS_WITH_RATIO} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(4,4rem)_7rem_6rem_9rem]`,
      `${STANDINGS_COLS_WITH_RATIO} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(4,4rem)_7rem_6rem_9rem_9rem]`,
    ],
  },
  "3/3": {
    plain: [
      NO_DRAW_COLS,
      `${NO_DRAW_COLS} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(3,4rem)_7rem_9rem]`,
      `${NO_DRAW_COLS} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(3,4rem)_7rem_9rem_9rem]`,
    ],
    ratio: [
      NO_DRAW_COLS_WITH_RATIO,
      `${NO_DRAW_COLS_WITH_RATIO} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(3,4rem)_7rem_6rem_9rem]`,
      `${NO_DRAW_COLS_WITH_RATIO} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(3,4rem)_7rem_6rem_9rem_9rem]`,
    ],
  },
  "6/1": {
    plain: [
      SPLIT_COLS,
      `${SPLIT_COLS} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(6,4rem)_7rem_9rem]`,
      `${SPLIT_COLS} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(6,4rem)_7rem_9rem_9rem]`,
    ],
  },
  "5/1": {
    plain: [
      SPLIT_NO_DRAW_COLS,
      `${SPLIT_NO_DRAW_COLS} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(5,4rem)_7rem_9rem]`,
      `${SPLIT_NO_DRAW_COLS} 2xl:grid-cols-[4rem_minmax(0,1fr)_repeat(5,4rem)_7rem_9rem_9rem]`,
    ],
  },
};
export function standingsTemplate(columns: readonly StandingsSlideColumn[], ratio: boolean, tiebreaks = 0): string {
  const shape = `${columns.length}/${columns.filter((c) => c.compact).length}`;
  const template = STANDINGS_TEMPLATES[shape];
  if (template === undefined) throw new Error(`standings slide: no grid template for ${shape} result columns`);
  const byCount = ratio ? template.ratio : template.plain;
  if (byCount === undefined) throw new Error(`standings slide: no grid template for ${shape} result columns with a ratio column`);
  const found = byCount[tiebreaks];
  if (found === undefined) throw new Error(`standings slide: no grid template for ${shape} result columns with ${tiebreaks} tie-break columns`);
  return found;
}
/** The most slides the footer marks with a dot each; past it the dots would run off the screen, and the counter says where you are. */
const MAX_DOTS = 40;
/** A cell the board folds below `lg` (the builder's `compact: false`). */
const foldBelowLg = (shown: boolean) => (shown ? "" : " max-lg:hidden");

/** The hall TV's kiosk chrome on the noticeboard (owner 2026-12-06): a full screen button that shows while someone is at the
 *  mouse or keys, and a held screen, with the note where the browser cannot hold one. It takes its place in the header row
 *  (`inline`), so it covers neither the title nor the slide. Its own component, so its idle clock re-renders it alone. */
export function SlideshowKiosk({ chrome }: { chrome: KioskWords }) {
  const revealed = useIdleReveal();
  return <KioskControls chrome={chrome} revealed={revealed} placement="inline" />;
}

export function Slideshow({
  title,
  slides,
  backHref,
  competitionId,
  divisionIds = [],
  realtime = false,
  themeStyle,
  logo = null,
  sponsors = [],
  labels,
  liveHref,
}: {
  title: string;
  slides: Slide[];
  backHref: string;
  /** The competition whose division door (`/api/v1/public/competitions/{id}/realtime-token`) admits the board to
   *  its private `division:{id}` topics. Never a token: that is fetched in the browser and kept out of props. */
  competitionId: string;
  /** Divisions on show — realtime subscription topics. */
  divisionIds?: string[];
  /** Org `realtime` entitlement, resolved server-side. */
  realtime?: boolean;
  /** --ps-* overrides from publicThemeStyle (Pro branding), resolved server-side. */
  themeStyle?: CSSProperties;
  /** Org logo URL (Pro branding), resolved server-side. */
  logo?: string | null;
  /** Org sponsor slots (v3/10 #5) — persistent strip above the footer, so
   *  sponsors are on screen the whole session, not one slide in N. */
  sponsors?: { name: string; logo?: string | null }[];
  /** Every string on the board, in one locale, resolved server-side by
   *  `slideshowLabels` (the public kiosk passes the org's default_locale). */
  labels: SlideshowLabels;
  /** Where a phone should go instead of this board (C1): Open the live page on
   *  the card shown below lg. The public kiosk passes the hub; an organiser
   *  board passes its own console page. */
  liveHref: string;
}) {
  const router = useRouter();
  // v13 (PROMPT-64): rotation is step-based so the in-play slide can pin —
  // slideAt interleaves it every other step while matches are live.
  const [step, setStep] = useState(0);
  const index = slideAt(step, slides);
  // Memoised on `slides` so the keyboard effect below can list it: a refresh
  // that hands down new slides (a match going live PINS its slide) must reach
  // the arrow keys, and the effect's `slides.length` alone cannot see a
  // same-length change.
  const setIndex = useCallback(
    (target: number | ((i: number) => number)) =>
      setStep((s) => {
        const current = slideAt(s, slides);
        const next = typeof target === "function" ? target(current) : target;
        return stepFor(((next % Math.max(slides.length, 1)) + Math.max(slides.length, 1)) % Math.max(slides.length, 1), slides);
      }),
    [slides],
  );
  const [clock, setClock] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);

  useEffect(() => {
    if (slides.length < 2) return;
    const t = setInterval(() => setStep((s) => s + 1), SLIDE_MS);
    return () => clearInterval(t);
  }, [slides.length]);

  // Realtime push (Pro): refresh on any division's score/schedule broadcast.
  // Any failure leaves `subscribed` false and the poll below takes over.
  // Keyed on the joined ids — router.refresh() hands us a fresh array each
  // time and identity-keying would tear down the sockets on every refresh.
  const divisionKey = divisionIds.join(",");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped when the door hands the client a fresh token after a channel
  // failed: the effect re-runs and rejoins every topic on it.
  const [rejoinTick, setRejoinTick] = useState(0);
  // The previous run's leaves. Until a leave completes, realtime-js hands back
  // the same-topic LEAVING channel, whose subscribe() does nothing; a rejoin
  // waits for them.
  const leavingRef = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    const ids = divisionKey ? divisionKey.split(",") : [];
    if (!realtime || ids.length === 0) return;
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return;
    let cancelled = false;
    // Ends the door's retries (a temporary refusal keeps the acquire pending) when this run is let go.
    const doorAbort = new AbortController();
    let session: DivisionRealtimeSession | null = null;
    // A channel of THIS run reported CHANNEL_ERROR or CLOSED.
    let failed = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const channels: any[] = [];
    const onPush = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => router.refresh(), 1000);
    };
    (async () => {
      try {
        const held = await acquireDivisionRealtime(competitionId, { signal: doorAbort.signal });
        // Null: the door refused for good (403, 404, …) or there is no client — the poll carries the board.
        if (held === null) return;
        if (cancelled) {
          held.release();
          return;
        }
        session = held;
        held.onRenewed(() => {
          if (!cancelled && failed) setRejoinTick((n) => n + 1);
        });
        await leavingRef.current;
        if (cancelled) return;
        // The divisions whose channel is SUBSCRIBED now. Push carries the board only while EVERY division has one:
        // a channel that fails later (and a renewal the door refuses) puts it back on the 45 s poll, and so does a
        // division the token does not cover.
        const up = new Set<string>();
        for (const id of ids) {
          if (!held.covers(id)) continue;
          channels.push(
            held.client
              .channel(`division:${id}`, { config: { private: true } })
              .on("broadcast", { event: "state_changed" }, onPush)
              .on("broadcast", { event: "schedule_changed" }, onPush)
              .subscribe((status: string) => {
                // After cleanup: the CLOSED is the leave this board asked for.
                if (cancelled) return;
                if (status === "SUBSCRIBED") up.add(id);
                else up.delete(id);
                if (status === "CHANNEL_ERROR" || status === "CLOSED") failed = true;
                setSubscribed(up.size === ids.length);
                held.channelStatus(status);
              }),
          );
        }
      } catch {
        // env missing / websocket refused → polling
      }
    })();
    return () => {
      cancelled = true;
      doorAbort.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      setSubscribed(false);
      leavingRef.current = Promise.all(channels.map((ch) => ch.unsubscribe?.())).catch(() => undefined);
      session?.release();
    };
  }, [realtime, divisionKey, competitionId, router, rejoinTick]);

  // Polling — primary refresh on Community, slow safety net once push is live.
  useEffect(() => {
    const t = setInterval(
      () => router.refresh(),
      subscribed ? SLIDESHOW_SUBSCRIBED_POLL_MS : SLIDESHOW_POLL_MS,
    );
    return () => clearInterval(t);
  }, [router, subscribed]);

  const clockLocale = labels.clockLocale;
  useEffect(() => {
    const tick = () => setClock(clockText(new Date(), clockLocale));
    tick();
    const t = setInterval(tick, 10_000);
    return () => clearInterval(t);
  }, [clockLocale]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // While the screen is full, Escape means "leave full screen" and the board stays: a browser that also hands the key to
      // the page must not carry the viewer off the board with it.
      if (e.key === "Escape" && !globalThis.document?.fullscreenElement) router.push(backHref);
      if (e.key === "ArrowRight") setIndex((i) => (i + 1) % Math.max(slides.length, 1));
      if (e.key === "ArrowLeft")
        setIndex((i) => (i - 1 + Math.max(slides.length, 1)) % Math.max(slides.length, 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, backHref, slides.length, setIndex]);

  const slide = slides[Math.min(index, Math.max(slides.length - 1, 0))];
  // The builder sets `pointRatio` on every row of a slide whose division ranks
  // on it, and on none otherwise; the column follows the rows.
  const ratioColumn = slide?.kind === "standings" && slide.rows.some((r) => r.pointRatio !== undefined);
  // W3 app-B T9 (ST-G21): a Swiss slide's tie-break columns, paired by index with each row's `tiebreaks`.
  const tiebreakColumns = slide?.kind === "standings" ? (slide.tiebreakColumns ?? []) : [];
  const standingsCols = slide?.kind === "standings" ? standingsTemplate(slide.columns, ratioColumn, tiebreakColumns.length) : STANDINGS_COLS;
  const liveCount = slides.reduce(
    (n, s) =>
      s.kind === "fixtures" ? n + s.items.filter((i) => i.status === "in_play").length : n,
    0,
  );
  // Owner (2026-12-08): nothing on a slide may leave the screen — a kiosk cannot be scrolled. From `lg` (a TV; below it the board is
  // behind the phone card, and a viewer who asks for it anyway keeps a page that scrolls) the board takes the screen's height
  // exactly, the rows or the tree are sized into what the title leaves, and a short screen gets a smaller title.
  const page = slide === undefined || slide.kind === "bracket" ? undefined : slide.page;

  return (
    // C1: below lg a card stands in for the board until the viewer chooses the
    // board (kiosk-phone-card.tsx). The board below is not re-indented inside it.
    <KioskPhoneGate liveHref={liveHref} labels={labels.phoneCard} themeStyle={themeStyle}>
    <div
      style={themeStyle}
      className={`relative flex min-h-screen${slide ? " lg:h-screen lg:min-h-0" : ""} flex-col overflow-hidden bg-court text-court-ink`}
    >
      {/* Static backdrop — soft accent wash from the top, vignette below.
          No animation: this board is left running on a TV all day. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute inset-x-0 top-0 h-[55vh] bg-[radial-gradient(80%_100%_at_50%_0%,color-mix(in_srgb,var(--ps-accent)_18%,transparent),transparent_70%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(130%_80%_at_50%_115%,rgba(0,0,0,0.45),transparent_60%)]" />
      </div>

      {/* Masthead — court slab bar with the accent keel, echoing the public site. */}
      <header className="relative z-10">
        <div className="flex items-center gap-5 px-10 py-4">
          <Link
            href={backHref}
            aria-label={labels.exit}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm font-medium text-court-muted ring-1 ring-inset ring-white/15 transition hover:bg-white/20 hover:text-court-ink"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2} />
            <span className="hidden sm:inline">{labels.back}</span>
          </Link>
          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
              alt=""
              className="h-10 w-10 shrink-0 rounded-md bg-white/10 object-cover"
            />
          )}
          <h1 className="min-w-0 truncate font-display text-3xl font-semibold uppercase tracking-wide">
            {title}
          </h1>
          {liveCount > 0 && (
            <span className="flex shrink-0 items-center gap-2 rounded-full bg-emerald-400/10 px-3 py-1 font-display text-lg font-semibold uppercase tracking-wide text-emerald-300 ring-1 ring-inset ring-emerald-400/30">
              <span className="animate-live-pulse h-2 w-2 rounded-full bg-emerald-400" />
              {labels.live}
            </span>
          )}
          <SlideshowKiosk chrome={labels.kiosk} />
          {clock && (
            <span className="shrink-0 font-display text-3xl font-semibold tabular-nums text-court-muted">
              {clock}
            </span>
          )}
        </div>
        <div aria-hidden className="h-0.5 bg-accent" />
      </header>

      {/* Slide — keyed on index so each rotation re-runs the entrance animation */}
      <main className={`relative z-10 flex flex-1 flex-col justify-center px-12 py-8${slide ? " min-h-0 lg:[@media(max-height:800px)]:py-3" : ""}`}>
        {!slide ? (
          <div className="text-center">
            <p className="font-display text-6xl font-bold uppercase tracking-tight">
              {labels.emptyTitle}
            </p>
            <p className="mt-4 text-xl text-court-muted">
              {labels.emptyBody}
            </p>
          </div>
        ) : (
          // K-2: from 2xl the slide widens past max-w-6xl, so a TV's width
          // goes to the rows. A bracket takes the whole width: it is scaled
          // into what it is given.
          <div
            key={index}
            className={`animate-slide-in mx-auto w-full${slide.kind === "bracket" ? "" : " max-w-6xl 2xl:max-w-[100rem]"} lg:flex lg:min-h-0 lg:flex-1 lg:flex-col`}
          >
            <div className="mb-8 lg:[@media(max-height:800px)]:mb-3">
              <p className="font-display text-xl font-semibold uppercase tracking-[0.28em] text-accent-line">
                {slide.division}
              </p>
              <div className="mt-1 flex items-baseline gap-4">
                <h2 className="font-display text-7xl font-bold uppercase leading-none tracking-tight lg:[@media(max-height:800px)]:text-5xl">
                  {slide.kind === "standings" ? slide.caption : slide.title}
                </h2>
                {/* Beside the title, not in it: a reader finds a table by its heading, on every page of it. */}
                {page !== undefined && (
                  <span data-testid="slide-page" className="shrink-0 font-display text-4xl font-semibold tabular-nums text-court-muted lg:[@media(max-height:800px)]:text-2xl">{`${page.n}/${page.of}`}</span>
                )}
              </div>
              <div aria-hidden className="mt-4 h-1 w-20 bg-accent lg:[@media(max-height:800px)]:hidden" />
            </div>

            {slide.kind === "bracket" ? (
              <div className="lg:min-h-0 lg:flex-1">
                <BracketSlide fixtures={slide.fixtures} stageKind={slide.stageKind ?? "knockout"} labels={labels} />
              </div>
            ) : slide.kind === "standings" ? (
              <div className="lg:min-h-0 lg:flex-1">
                <FitToHeight>
                  <div className={`grid ${standingsCols} gap-x-5 px-6 pb-2 font-display text-base font-semibold uppercase tracking-[0.2em] text-court-muted`}>
                    <span>#</span>
                    <span>{labels.entrant}</span>
                    {slide.columns.map((c) => (
                      <span key={c.key} className={`text-right${foldBelowLg(c.compact)}`}>
                        {labels[c.key]}
                      </span>
                    ))}
                    <span className="text-right">{labels.points}</span>
                    {ratioColumn && <span className="text-right">{labels.pointRatio}</span>}
                    {tiebreakColumns.map((c) => (
                      <span key={c.key} className="text-right max-2xl:hidden">
                        {c.header}
                      </span>
                    ))}
                  </div>
                  {/* A short TV tightens the space around eight rows, not their type. */}
                  <div className="space-y-2 lg:[@media(max-height:800px)]:space-y-1.5">
                    {slide.rows.map((r, i) => {
                      // W2d T17 (X-TB-6): a level table draws no row as first — and neither does a later page of any table.
                      const leads = i === 0 && !slide.level && (slide.page?.n ?? 1) === 1;
                      return (
                        <div
                          key={r.rank + r.name}
                          className={`relative grid ${standingsCols} items-center gap-x-5 rounded-lg bg-white/[0.05] px-6 py-2.5 ring-1 ring-inset ring-white/10 lg:[@media(max-height:800px)]:py-1`}
                        >
                          {leads && (
                            <span
                              aria-hidden
                              className="absolute inset-y-0 left-0 w-1 rounded-l-lg bg-accent"
                            />
                          )}
                          <span>
                            {leads ? (
                              <span className="flex h-10 w-10 items-center justify-center rounded-md bg-accent font-display text-2xl font-bold text-accent-ink lg:[@media(max-height:800px)]:h-9 lg:[@media(max-height:800px)]:w-9">
                                {r.rank}
                              </span>
                            ) : (
                              <span className="pl-2.5 font-display text-2xl font-semibold text-court-muted">
                                {r.rank}
                              </span>
                            )}
                          </span>
                          <span style={{ "--ss-name-em": nameWidthEm(r.name) } as CSSProperties} className="min-w-0 [container-type:inline-size]">
                            <span className="block truncate font-display text-3xl font-semibold lg:text-[length:clamp(1.125rem,calc(100cqi/var(--ss-name-em)),1.875rem)]">{r.name}</span>
                          </span>
                          {slide.columns.map((c, j) => (
                            <span
                              key={c.key}
                              className={`text-right font-display text-2xl tabular-nums text-court-muted${foldBelowLg(c.compact)}`}
                            >
                              {r.results[j]}
                            </span>
                          ))}
                          <span className="text-right font-display text-4xl font-bold tabular-nums text-accent-line lg:[@media(max-height:800px)]:leading-none">
                            {r.points}
                          </span>
                          {ratioColumn && (
                            <span className="text-right font-display text-2xl tabular-nums text-court-muted">
                              {r.pointRatio ?? "—"}
                            </span>
                          )}
                          {tiebreakColumns.map((c, j) => (
                            <span key={c.key} className="text-right font-display text-2xl tabular-nums text-court-muted max-2xl:hidden">
                              {r.tiebreaks?.[j] ?? "—"}
                            </span>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </FitToHeight>
              </div>
            ) : (
              <FixtureRows items={slide.items} labels={labels} />
            )}
          </div>
        )}
      </main>

      {/* Sponsor strip (v3/10 #5) — quiet, always on, venue-advertising. */}
      {sponsors.length > 0 && (
        <div className="relative z-10 flex items-center justify-center gap-8 px-10 pb-3">
          <span className="text-[11px] font-semibold uppercase tracking-[0.3em] text-court-muted">
            {labels.sponsors}
          </span>
          {sponsors.slice(0, 6).map((s) => (
            <span key={s.name} className="flex items-center gap-2 text-sm text-court-muted">
              {s.logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={s.logo}
                  alt=""
                  className="h-6 w-6 rounded bg-white/90 object-contain p-0.5"
                />
              ) : null}
              {s.name}
            </span>
          ))}
        </div>
      )}

      {/* Footer — slide counter, per-slide progress rail, jump dots. */}
      {slides.length > 1 && (
        <footer className="relative z-10 flex items-center gap-6 px-10 pb-6">
          <span className="shrink-0 font-display text-lg font-semibold tabular-nums text-court-muted">
            {index + 1} / {slides.length}
          </span>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
            <div
              key={index}
              className="animate-slide-progress h-full rounded-full bg-accent"
              style={{ animationDuration: `${SLIDE_MS}ms` }}
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {slides.length <= MAX_DOTS && slides.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={fill(labels.slide, "n", i + 1)}
                onClick={() => setIndex(i)}
                className={`h-2 rounded-full transition-all ${
                  i === index ? "w-6 bg-accent" : "w-2 bg-white/20 hover:bg-white/40"
                }`}
              />
            ))}
          </div>
        </footer>
      )}
    </div>
    </KioskPhoneGate>
  );
}

/** The most matches one column of a fixtures slide holds before it takes a second. */
const ROWS_PER_COLUMN = 8;
// A fixtures row's own measures, in em of the row. The name takes the track the others leave; `ROW_NAME_EM` is the least it is given:
// where the screen is too narrow for that, the whole row gets smaller. `ROW_PAD_EM` and `ROW_GAP_EM` are the li's `px-[…]` and
// `gap-x-[…]` classes, spelled there for Tailwind's scanner.
const ROW_ROUND_NAMED_EM = 5.5;
const ROW_ROUND_CODE_EM = 2.6;
const ROW_STATUS_EM = 4.5;
const ROW_NAME_EM = 14;
const ROW_PAD_EM = 0.8;
const ROW_GAP_EM = 0.45;

// Owner layout A (2026-12-08): each match is two lines — a side, its match figure, its sets — in columns every row of the slide
// shares. One size for the slide, from the room the title leaves: the rows divide its height (`cqh`), so eight matches fit a 720px
// screen and four fill a TV, and its width (`cqw`) keeps the names a track of their own.
function FixtureRows({ items, labels }: { items: FixtureSlideItem[]; labels: SlideshowLabels }) {
  const tracks = scoreTracks(items, labels.vs);
  const columns = items.length > ROWS_PER_COLUMN ? 2 : 1;
  const rows = Math.ceil(items.length / columns);
  // N1d d4: a public kiosk row carries its round NAME ("Losers' round 1") and takes a wider first column that may wrap to two
  // lines; an organiser board row carries none and keeps its short code in a narrow one.
  const named = items.some((f) => f.roundName !== undefined);
  const setTracks = tracks.sets > 0 ? ` repeat(${tracks.sets},${tracks.set}em)` : "";
  const roundEm = named ? ROW_ROUND_NAMED_EM : ROW_ROUND_CODE_EM;
  const template = `${roundEm}em minmax(0,1fr) ${tracks.figure}em${setTracks} ${ROW_STATUS_EM}em`;
  const statusColumn = 4 + tracks.sets;
  const rowEm = roundEm + tracks.figure + tracks.sets * tracks.set + ROW_STATUS_EM + ROW_NAME_EM + 2 * ROW_PAD_EM + (3 + tracks.sets) * ROW_GAP_EM;
  const em = (n: number) => Math.round(n * 100) / 100;
  const widthEm = em(columns * rowEm + (columns - 1) * 0.8);
  return (
    // The second column, and the sizing into the screen's height, are a TV's (`lg`); below it the list is one column that scrolls
    // with the page, sized from the width alone.
    <div className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:justify-center lg:[container-type:size]">
      <ul
        className={`grid grid-cols-1 gap-x-[0.8em] gap-y-[0.35em] font-display text-[length:var(--ss-font-narrow)] lg:text-[length:var(--ss-font)]${columns === 2 ? " lg:grid-flow-col lg:grid-cols-2" : ""}`}
        style={
          {
            "--ss-rows": rows,
            "--ss-font": `clamp(0.75rem, min(calc(100cqh / (var(--ss-rows) * 3.4)), calc(100cqw / ${widthEm})), 2.25rem)`,
            "--ss-font-narrow": `clamp(0.75rem, calc(100cqw / ${em(rowEm)}), 1.5rem)`,
            ...(columns === 2 ? { gridTemplateRows: `repeat(${rows},auto)` } : {}),
          } as CSSProperties
        }
      >
        {items.map((f, i) => {
          const live = f.status === "in_play";
          const side = (n: 0 | 1) => {
            const logo = n === 0 ? f.homeLogo : f.awayLogo;
            return (
              <>
                <span className="flex min-w-0 items-center gap-[0.4em] text-[1.1em] leading-[1.2]" style={{ gridColumn: 2, gridRow: n + 1 }}>
                  {logo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={logo} alt="" aria-hidden className="h-[1.1em] w-[1.1em] shrink-0 rounded-[0.2em] bg-white/90 object-contain p-px" />
                  )}
                  <SideName name={n === 0 ? f.home : f.away} winner={f.winner === n} lost={f.winner !== undefined && f.winner !== n} />
                </span>
                <LineCells score={f.score} side={n} winner={f.winner} first={3} />
              </>
            );
          };
          return (
            <li
              key={i}
              className={`relative grid min-w-0 items-center gap-x-[0.45em] rounded-lg px-[0.8em] py-[0.2em] ring-1 ring-inset ring-white/10 ${
                live ? "bg-white/[0.09]" : "bg-white/[0.05]"
              }`}
              style={{ gridTemplateColumns: template }}
            >
              {live && <span aria-hidden className="absolute inset-y-0 left-0 w-1 rounded-l-lg bg-emerald-400" />}
              <span
                className={`line-clamp-2 min-w-0 break-words font-semibold uppercase leading-tight text-court-muted ${named ? "text-[0.65em]" : "text-[0.75em]"}`}
                style={{ gridColumn: 1, gridRow: "1 / span 2" }}
              >
                {f.roundName ?? fill(labels.round, "round", f.round)}
              </span>
              {f.ifNeeded === true ? (
                // W6 app PR B Task 11 fix round 1 (I1): the grand-final reset nobody owes yet - its word where the two slot labels and the "vs" were, across their tracks.
                <span
                  data-testid="slide-row-if-needed"
                  className="min-w-0 px-1 text-[1.1em] font-semibold italic leading-[2.4] text-court-muted"
                  style={{ gridColumn: `2 / span ${2 + tracks.sets}`, gridRow: "1 / span 2" }}
                >
                  {labels.ifNeeded}
                </span>
              ) : (
                <>
                  {side(0)}
                  {side(1)}
                  <ScoreWords score={f.score} tag={f.tag} empty={labels.vs} place={{ gridColumn: `3 / span ${1 + tracks.sets}`, gridRow: "1 / span 2" }} />
                </>
              )}
              <span
                className="flex flex-col items-end justify-center text-[0.65em] font-semibold uppercase leading-snug tracking-wide"
                style={{ gridColumn: statusColumn, gridRow: "1 / span 2" }}
              >
                <ScoreTag score={f.score} className="font-bold text-accent-line" />
                <span className="flex items-center justify-end gap-2">
                {live ? (
                  <>
                    <span className="animate-live-pulse h-2 w-2 rounded-full bg-emerald-400" />
                    <span className="text-emerald-300">{labels.live}</span>
                  </>
                ) : f.ifNeeded === true ? null : (
                  <span className="text-court-muted">
                    {/* Loop R M-11: a credited result's house tag in place of the status word ("Forfeit" for
                        every reason, "Ended" for a DLS abandon), as the organiser's result line draws it — a
                        symbol named by its expansion, its case kept on its own span (this cell uppercases). */}
                    {f.statusTag ? (
                      <span role="img" aria-label={f.statusTag.full} title={f.statusTag.full} className="normal-case">
                        {f.statusTag.word}
                      </span>
                    ) : (
                      (labels.status as Record<string, string | undefined>)[f.status] ?? f.status
                    )}
                  </span>
                )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// v13 (PROMPT-64) + G-audit: bracket slides for all three shapes — the
// knockout tree, the double-elim lanes, the stepladder rungs — from the same
// shared engine geometry as console / public / PDF.
function BracketSlide({
  fixtures,
  stageKind,
  labels,
}: {
  fixtures: BracketSlideFixture[];
  stageKind: "knockout" | "double_elim" | "stepladder" | "page_playoff";
  labels: SlideshowLabels;
}) {
  if (stageKind === "stepladder") return <LadderSlide fixtures={fixtures} labels={labels} />;
  if (stageKind === "page_playoff") return <PagePlayoffSlide fixtures={fixtures} labels={labels} />;
  if (stageKind === "double_elim") return <DoubleElimSlide fixtures={fixtures} labels={labels} />;
  const result = twoSidedBracket(fixtures);
  if (!result.ok) return null;
  const layout = result.layout;
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const rowsPerSide = Math.max(1, layout.nodes.filter((n) => n.col === 0 && n.side === "L").length);
  const SLOT_H = 96;
  const NODE_H = 66;
  // Left to right: the left side's rounds, the final in the centre, the right side's rounds inwards-out.
  const at = (side: "L" | "R" | "center", col: number): number => (side === "L" ? col : side === "R" ? 2 * layout.colsPerSide - col : layout.colsPerSide);
  const columns = treeColumns(
    Array.from({ length: 2 * layout.colsPerSide + 1 }, (_, i) => layout.nodes.filter((n) => at(n.side, n.col) === i).flatMap((n) => byId.get(n.fixtureId) ?? [])),
    210,
    22,
  );
  const totalW = columns.at(-1)!.left + columns.at(-1)!.width;
  const totalH = Math.max(rowsPerSide * SLOT_H, SLOT_H * 2) + (layout.thirdPlaceId ? NODE_H + 18 : 0);
  const nodeTop = (side: "L" | "R" | "center", col: number, row: number): number => {
    if (side === "center") {
      const centre = (rowsPerSide * SLOT_H) / 2 - NODE_H / 2;
      return row === 0 ? centre : centre + NODE_H + 18;
    }
    return rowCenter(col, row) * SLOT_H - NODE_H / 2;
  };
  return (
    <FitToWidth width={totalW} height={totalH} narrow="scroll">
      <div className="relative mx-auto" style={{ width: totalW, height: totalH }} data-testid="slide-bracket">
        <svg aria-hidden className="absolute inset-0" width={totalW} height={totalH} viewBox={`0 0 ${totalW} ${totalH}`}>
          {layout.connectors.map((c, i) => {
            const isFinal = c.col === layout.colsPerSide;
            const fromCol = c.col - 1;
            const source = columns[at(c.side, fromCol)]!;
            const target = columns[at(isFinal ? "center" : c.side, c.col)]!;
            // A line leaves its feeder's inner edge and meets its target's outer one.
            const fx = c.side === "L" ? source.left + source.width : source.left;
            const fy = rowCenter(fromCol, c.fromRow) * SLOT_H;
            const tx = c.side === "L" ? target.left : target.left + target.width;
            const ty = isFinal ? (rowsPerSide * SLOT_H) / 2 : rowCenter(c.col, c.toRow) * SLOT_H;
            const midX = (fx + tx) / 2;
            return <path key={i} d={`M ${fx} ${fy} H ${midX} V ${ty} H ${tx}`} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />;
          })}
        </svg>
        {layout.nodes.map((node) => {
          const f = byId.get(node.fixtureId);
          if (!f) return null;
          const live = f.status === "in_play";
          const column = columns[at(node.side, node.col)]!;
          return (
            <div
              key={node.fixtureId}
              data-testid="slide-node"
              data-side={node.side}
              className={`absolute rounded-lg px-4 py-1 ring-1 ring-inset ring-white/10 ${live ? "bg-white/[0.12]" : "bg-white/[0.05]"}`}
              style={{ left: column.left, top: nodeTop(node.side, node.col, node.row), width: column.width, height: NODE_H }}
            >
              <BracketNode f={f} labels={labels} tracks={column.tracks} />
            </div>
          );
        })}
      </div>
    </FitToWidth>
  );
}

/** A node's two lines, an unseated side by its slot label. */
function BracketNode({ f, labels, tracks }: { f: BracketSlideFixture; labels: SlideshowLabels; tracks: ScoreTracks }) {
  return (
    <NodeLines
      home={f.home ?? labels.tbd}
      away={f.away ?? labels.tbd}
      score={f.score}
      tag={f.tag}
      winner={f.winner}
      live={f.status === "in_play"}
      tracks={tracks}
    />
  );
}

// Stepladder on the big screen: summit at the top, climbers below.
function LadderSlide({ fixtures, labels }: { fixtures: BracketSlideFixture[]; labels: SlideshowLabels }) {
  const rungs = [...fixtures].sort((a, b) => b.round_no - a.round_no);
  const tracks = scoreTracks(fixtures);
  const WIDTH = 768;
  const LABEL_H = 24;
  const RUNG_H = 80;
  const GAP = 16;
  const height = rungs.length * (LABEL_H + RUNG_H) + Math.max(rungs.length - 1, 0) * GAP;
  return (
    <FitToWidth width={WIDTH} height={height} narrow="fluid">
      <div className="relative mx-auto flex w-full max-w-3xl flex-col" style={{ gap: GAP }} data-testid="slide-bracket">
        {rungs.map((f, i) => {
          const live = f.status === "in_play";
          return (
            <div key={f.id}>
              <p className="font-display text-sm font-semibold uppercase tracking-[0.18em] text-white/50" style={{ height: LABEL_H }}>
                {i === 0 ? labels.final : fill(labels.rung, "n", rungs.length - i)}
              </p>
              <div
                data-testid="slide-node"
                className={`relative rounded-lg px-5 py-2 ring-1 ring-inset ring-white/10 ${live ? "bg-white/[0.12]" : "bg-white/[0.05]"}`}
                style={{ height: RUNG_H }}
              >
                <BracketNode f={f} labels={labels} tracks={tracks} />
              </div>
            </div>
          );
        })}
      </div>
    </FitToWidth>
  );
}

// Double elimination on the big screen: winners lane over losers lane, grand
// final (+ reset) joining the lane finals — mirrors the console/public math.
function DoubleElimSlide({ fixtures, labels }: { fixtures: BracketSlideFixture[]; labels: SlideshowLabels }) {
  const result = doubleElimBracket(fixtures);
  if (!result.ok) return null;
  const layout = result.layout;
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const SLOT_H = 96;
  const NODE_H = 66;
  const LANE_GAP = 56;
  const LABEL_H = 28;
  const wbH = Math.max(layout.wbRows, 1) * SLOT_H;
  const lbH = Math.max(layout.lbRows, 0) * SLOT_H;
  const wbTop = LABEL_H;
  const lbTop = wbTop + wbH + LANE_GAP + (lbH > 0 ? LABEL_H : 0);
  // The two lanes share their columns; the grand final and the reset stand after them.
  const laneCols = Math.max(layout.k, layout.lbCols);
  const at = (n: { lane: "WB" | "LB" | "GF"; col: number }): number => (n.lane === "GF" ? laneCols + n.col : n.col);
  const columns = treeColumns(
    Array.from({ length: laneCols + (layout.resetId !== undefined ? 2 : 1) }, (_, i) => layout.nodes.filter((n) => at(n) === i).flatMap((n) => byId.get(n.fixtureId) ?? [])),
    210,
    22,
  );
  const right = (i: number): number => columns[i]!.left + columns[i]!.width;
  const gfX = columns[laneCols]!.left;
  // W6 app PR B Task 11 (R24 pick 4): a reset that is not needed is REMOVED - no tile, no "Reset" caption, no reserved column (the slide is as wide as a reset-less bracket's).
  // Before GF1 settles it is a dashed "If needed" tile. The wire says which (`BracketSlideFixture.reset`, written from the stored row by the slide builders).
  const resetOmitted = layout.resetId !== undefined && byId.get(layout.resetId)?.reset === "not_owed";
  const totalW = right(layout.resetId !== undefined && !resetOmitted ? laneCols + 1 : laneCols);
  const totalH = lbTop + lbH;
  const wbY = (col: number, row: number) => wbTop + rowCenter(col, row) * SLOT_H;
  const lbY = (col: number, row: number) => lbTop + rowCenter(lbRowUnit(col), row) * SLOT_H;
  const gfY = (wbTop + (lbH > 0 ? lbTop + lbH : wbTop + wbH)) / 2;
  const label = "absolute font-display text-sm font-semibold uppercase tracking-[0.18em] text-white/50";
  const node = (f: BracketSlideFixture, { left, width, tracks }: TreeColumn, top: number) => {
    const live = f.status === "in_play";
    if (f.reset === "if_needed") {
      return (
        <div
          key={f.id}
          data-testid="slide-reset-if-needed"
          className="absolute flex items-center justify-center rounded-lg border border-dashed border-white/25 px-4 py-2 font-display text-xl font-semibold italic leading-tight text-white/50"
          style={{ left, top, width, height: NODE_H }}
        >
          {/* No `truncate`: its overflow clip cut the italic final "d" of "If needed" (M2). The word is short, so it wraps if a locale's is long; `pr-1` is the italic overhang's room. */}
          <span className="min-w-0 break-words pr-1 text-center">{labels.ifNeeded}</span>
        </div>
      );
    }
    return (
      <div
        key={f.id}
        data-testid="slide-node"
        className={`absolute rounded-lg px-4 py-1 ring-1 ring-inset ring-white/10 ${live ? "bg-white/[0.12]" : "bg-white/[0.05]"}`}
        style={{ left, top, width, height: NODE_H }}
      >
        <BracketNode f={f} labels={labels} tracks={tracks} />
      </div>
    );
  };
  return (
    // A2 (T74): a kiosk cannot be scrolled and the tree is 1392px for a bracket of eight, so the slide SCALES to the width it has (the reset column is the last, and a scroller cut it).
    <FitToWidth width={totalW} height={totalH} narrow="width">
      <div className="relative mx-auto" style={{ width: totalW, height: totalH }} data-testid="slide-bracket">
        <span className={label} style={{ left: 0, top: 0 }}>{labels.winnersBracket}</span>
        {lbH > 0 && <span className={label} style={{ left: 0, top: wbTop + wbH + LANE_GAP }}>{labels.losersBracket}</span>}
        <svg aria-hidden className="absolute inset-0" width={totalW} height={totalH} viewBox={`0 0 ${totalW} ${totalH}`}>
          {layout.connectors.map((c, i) => {
            const y = c.lane === "WB" ? wbY : lbY;
            const fx = right(c.col - 1);
            const tx = columns[c.col]!.left;
            const fy = y(c.col - 1, c.fromRow);
            const ty = y(c.col, c.toRow);
            const midX = (fx + tx) / 2;
            return <path key={i} d={`M ${fx} ${fy} H ${midX} V ${ty} H ${tx}`} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />;
          })}
          <path d={`M ${right(layout.k - 1)} ${wbY(layout.k - 1, 0)} H ${gfX - 12} V ${gfY} H ${gfX}`} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
          {layout.lbCols > 0 && (
            <path d={`M ${right(layout.lbCols - 1)} ${lbY(layout.lbCols - 1, 0)} H ${gfX - 12} V ${gfY} H ${gfX}`} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
          )}
        </svg>
        {layout.nodes.map((n) => {
          const f = byId.get(n.fixtureId);
          // A void line (`noMatch`) keeps its slot - the layout above counted it - and draws nothing: the public screen leaves it out.
          if (!f || f.noMatch === true) return null;
          const top = n.lane === "WB" ? wbY(n.col, n.row) - NODE_H / 2 : n.lane === "LB" ? lbY(n.col, n.row) - NODE_H / 2 : gfY - NODE_H / 2;
          const column = columns[at(n)]!;
          return (
            <span key={n.fixtureId} data-lane={n.lane} className="contents">
              {n.lane === "GF" && (
                <span className={label} style={{ left: column.left, top: top - LABEL_H + 6 }}>
                  {n.col === 0 ? labels.grandFinal : labels.reset}
                </span>
              )}
              {node(f, column, top)}
            </span>
          );
        })}
      </div>
    </FitToWidth>
  );
}

// Page playoffs (IPL) on the big screen — same card as console/public/poster.
function PagePlayoffSlide({ fixtures, labels }: { fixtures: BracketSlideFixture[]; labels: SlideshowLabels }) {
  const result = pagePlayoffBracket(fixtures);
  if (!result.ok) return null;
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const tracks = scoreTracks(fixtures);
  const NODE_W = nodeWidth(272, tracks);
  const COL_W = NODE_W + 28;
  const NODE_H = 72;
  const LABEL_H = 26;
  const pos: Record<string, { x: number; y: number }> = {
    q1: { x: 0, y: LABEL_H },
    eliminator: { x: 0, y: LABEL_H + 210 },
    q2: { x: COL_W, y: LABEL_H + 132 },
    final: { x: 2 * COL_W, y: LABEL_H + 62 },
  };
  const LABELS: Record<string, string> = {
    q1: labels.qualifier1,
    eliminator: labels.eliminator,
    q2: labels.qualifier2,
    final: labels.final,
  };
  const totalW = 2 * COL_W + NODE_W;
  const totalH = LABEL_H + 210 + NODE_H + 10;
  const cy = (slot: string) => pos[slot]!.y + NODE_H / 2;
  const rxx = (slot: string) => pos[slot]!.x + NODE_W;
  return (
    <FitToWidth width={totalW} height={totalH} narrow="scroll">
      <div className="relative mx-auto" style={{ width: totalW, height: totalH }} data-testid="slide-bracket">
        <svg aria-hidden className="absolute inset-0" width={totalW} height={totalH} viewBox={`0 0 ${totalW} ${totalH}`}>
          <path d={`M ${rxx("q1")} ${cy("q1")} H ${(rxx("q1") + pos.q2!.x) / 2} V ${cy("q2")} H ${pos.q2!.x}`} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" strokeDasharray="5 4" />
          <path d={`M ${rxx("eliminator")} ${cy("eliminator")} H ${(rxx("eliminator") + pos.q2!.x) / 2} V ${cy("q2")} H ${pos.q2!.x}`} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
          <path d={`M ${rxx("q1")} ${cy("q1")} H ${(rxx("q1") + pos.final!.x) / 2 + 44} V ${cy("final")} H ${pos.final!.x}`} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
          <path d={`M ${rxx("q2")} ${cy("q2")} H ${(rxx("q2") + pos.final!.x) / 2} V ${cy("final")} H ${pos.final!.x}`} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
        </svg>
        {result.layout.nodes.map((n) => {
          const f = byId.get(n.fixtureId);
          if (!f) return null;
          const p = pos[n.slot]!;
          const live = f.status === "in_play";
          return (
            <span key={n.fixtureId} data-slot={n.slot} className="contents">
              <span className="absolute font-display text-sm font-semibold uppercase tracking-[0.18em] text-white/50" style={{ left: p.x, top: p.y - LABEL_H + 4 }}>
                {LABELS[n.slot]}
              </span>
              <div data-testid="slide-node" className={`absolute rounded-lg px-4 py-1 ring-1 ring-inset ring-white/10 ${live ? "bg-white/[0.12]" : "bg-white/[0.05]"}`} style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}>
                <BracketNode f={f} labels={labels} tracks={tracks} />
              </div>
            </span>
          );
        })}
      </div>
    </FitToWidth>
  );
}
