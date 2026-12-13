"use client";
// The hall TV channel's screen (hall TV slideshow, Task 6; design §5-§8): the ONE client shell the three addresses mount (the signed-in
// board, the public Present screen and `/tv/{code}`). It owns what the drawing code must not: where the data comes from, what is on
// screen and for how long, the keys, the wall clock and the kiosk chrome.
//
//   the feed     -> `page` (the signed-in board and the public screen: the page is rendered again, `use-page-feed.ts`) or `tv` (the
//                   `/tv/{code}` read, `useTvLive` with a safety read, a gap between reads and a deadline that suits a read which
//                   builds decks). Both hand the SAME shell the newest answer and its health.
//   the timing   -> `use-rotation.ts`: one timer, a turn holds its own time, and a refresh that takes the scene on screen away does
//                   not cut it: it is drawn from the answer that held it until its turn ends.
//   the change   -> the net line crosses and uncovers the new scene (`channel.css`); reduced motion cuts, with no line.
//   the live clock -> `use-live-clock.ts` (the running time, counted on the server's clock) and the sport's own clock
//                   (`useCourtClock`); a public screen (`matchTime` false) draws no time of any kind.
//   no scoring link -> the live scene hands the court board a frame with none (`live-scene.tsx`), and nothing here asks for one.
//
// The kiosk chrome is the hall TV's own (`components/kiosk`: Full screen, keep awake). Left and Right step the turns; Escape goes
// back, except in full screen where it means leave full screen. A phone (a narrow, touch viewport) is shown a short note with this
// page's address instead (`phone-note.tsx`, owner 2026-12-13), and none of the screen below is mounted for it, so no feed starts.
import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactElement } from "react";
import { KioskControls, useIdleReveal, type ActivitySource, type FullscreenEnv } from "@/components/kiosk/kiosk-controls";
import type { KioskWords } from "@/components/kiosk/kiosk-words";
import type { WakeLockEnv, WakeLockState } from "@/components/kiosk/wake-lock";
import Link from "@/components/ui/console-link";
import { usePrefersReducedMotion } from "@/components/ui/use-prefers-reduced-motion";
import { t } from "@/lib/i18n-runtime";
import "../core/design-sheets";
import { tvFace } from "../core/tv-face";
import { labelsFor, type TvReplacedWords } from "../core/tv-labels";
import { TvStage } from "../core/tv-stage";
import { TvStageShell } from "../core/tv-stage-shell";
import { readTvView, type TvRead, type TvTarget } from "../core/tv-transport";
import { useCourtClock } from "../core/use-court-clock";
import { useTvLive, type TvLiveDeps } from "../core/use-tv-live";
import { designFor } from "../designs";
import type { TvFrame } from "../designs/types";
import { BracketScene } from "./bracket-scene";
import { CHANNEL_READ_DEADLINE_MS, MIN_READ_GAP_MS, PAGE_IDLE_MS, SAFETY_READ_MS, clockText, type ChannelFeed } from "./channel-clock";
import { ChampionScene } from "./champion-scene";
import "./channel.css";
import { ChannelFrame } from "./frame";
import { HoldingScene } from "./holding-scene";
import { LiveScene } from "./live-scene";
import { PhoneNote, useIsPhone } from "./phone-note";
import { bracketTurnOf, holdingStartsAt, railOf, slideOfTurn, type Turn } from "./playlist";
import { ResultsScene } from "./results-scene";
import { TableScene } from "./table-scene";
import type { ChannelData, ChannelLive, ChannelWords, TvHealth, TvLabels } from "./types";
import { UpNextScene } from "./up-next-scene";
import { elapsedNow, useLiveClock, type LiveClock } from "./use-live-clock";
import { usePageFeed } from "./use-page-feed";
import { useRotation, type RotationSeams } from "./use-rotation";

/** Test seams. Absent, the real browser's. */
export interface ChannelSeams {
  activity?: ActivitySource;
  fullscreen?: FullscreenEnv;
  wakeLock?: () => WakeLockEnv;
  rotation?: RotationSeams;
  /** `useTvLive`'s own (a `tv` feed). */
  live?: Partial<TvLiveDeps<ChannelData>>;
  /** The device's clock, for the running time. */
  clock?: () => number;
}

export interface ChannelScreenProps {
  data: ChannelData;
  feed: ChannelFeed;
  words: ChannelWords;
  tvLabels: TvLabels;
  /** The two words an unavailable screen swaps in once its link was replaced (a `tv` feed: its link can be revoked or regenerated
   *  while it is on). Absent, the plain unavailable words. */
  replacedLabels?: TvReplacedWords;
  /** The language's clock, `words.clockLocale`: the wall clock is written in it, never in the browser's. */
  clockLocale: string;
  chrome: KioskWords;
  /** Where Escape and the Back link go; null on an address with nowhere to go back to (`/tv/{code}`). */
  backHref: string | null;
  /** Whether a live match shows a running time and the sport's own clock. The public screen shows none. */
  matchTime: boolean;
  seams?: ChannelSeams;
}

export type PageFedProps = ChannelScreenProps & { feed: Extract<ChannelFeed, { kind: "page" }> };
export type TvFedProps = ChannelScreenProps & { feed: Extract<ChannelFeed, { kind: "tv" }> };

export function ChannelScreen(props: ChannelScreenProps): ReactElement {
  // Not known on the server or while hydrating, so the server's markup is the screen (hidden from a phone by `channel.css`); on a phone
  // the note replaces it the moment the browser has been asked. Both feeds live below this line, so a phone mounts neither.
  const phone = useIsPhone();
  if (phone) return <PhoneNote words={props.words.phoneNote} lang={props.data.locale} />;
  return props.feed.kind === "page" ? <PageFedChannel {...props} feed={props.feed} /> : <TvFedChannel {...props} feed={props.feed} />;
}

// ── the two feeds ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export function PageFedChannel({ feed, ...rest }: PageFedProps): ReactElement {
  const router = useRouter();
  const health = usePageFeed(feed, rest.data, () => router.refresh());
  return <ChannelShell {...rest} health={health} />;
}

/** What a division's channel listens to: the competition's divisions, or nothing when it has none. Module-level and pure. */
const targetOf = (data: ChannelData): TvTarget | null =>
  data.divisions.length === 0 ? null : { kind: "divisions", competitionId: data.competitionId, divisionIds: data.divisions.map((d) => d.divisionId) };
const inPlay = (data: ChannelData): boolean => data.live.length > 0;

export function TvFedChannel({ feed, replacedLabels, ...rest }: TvFedProps): ReactElement {
  const live = useTvLive<ChannelData>(
    { view: rest.data, serverTime: feed.serverTime },
    {
      code: feed.code,
      realtime: feed.realtime,
      targetOf,
      liveOf: inPlay,
      safetyMs: SAFETY_READ_MS,
      minGapMs: MIN_READ_GAP_MS,
      deadlineMs: CHANNEL_READ_DEADLINE_MS,
      // Nothing started means no division to hear a start on: the holding scene reads as often as the signed-in channel's does.
      idleMs: PAGE_IDLE_MS,
    },
    // Every read asks in the language the page was drawn in. A seam's own `read` wins: a test hands its own.
    { read: askingIn(feed.lang), ...rest.seams?.live },
  );
  // A link that stops opening (revoked, replaced, its competition archived) answers the neutral view, whose empty channel would draw
  // the holding scene as if nothing had started. The court screens' own screen says what happened instead.
  if (live.view.state === "unavailable") {
    const labels = replacedLabels === undefined ? rest.tvLabels : labelsFor(rest.tvLabels, replacedLabels, live.replaced);
    return (
      <div data-testid="kiosk-board">
        <UnavailableChannel labels={labels} health={live.health} lang={feed.lang} chrome={rest.chrome} seams={rest.seams} />
      </div>
    );
  }
  return (
    <div data-testid="kiosk-board">
      <ChannelShell {...rest} data={live.view} health={live.health} />
    </div>
  );
}

/** The read of a `/tv/{code}` feed: the endpoint's, in `lang`. Module-level, so a feed's seam never sees a fresh function per render. */
const readers = new Map<string, TvRead<ChannelData>>();
function askingIn(lang: string): TvRead<ChannelData> {
  let read = readers.get(lang);
  if (read === undefined) {
    read = ((code, signal) => readTvView(code, signal, { lang })) as TvRead<ChannelData>;
    readers.set(lang, read);
  }
  return read;
}

/** The screen of a link that opens nothing: the court board's own unavailable screen (`designs/generic/screens.tsx`), in the stage the
 *  channel sits in, with the kiosk chrome and no QR. `labels` already carry the right words (plain, or the replaced ones). */
export function UnavailableChannel({
  labels,
  health,
  lang,
  chrome,
  seams,
}: {
  labels: TvLabels;
  health: TvHealth;
  /** The language the page was drawn in. */
  lang: string;
  chrome: KioskWords;
  seams?: Pick<ChannelSeams, "activity" | "fullscreen" | "wakeLock"> | undefined;
}): ReactElement {
  const reducedMotion = usePrefersReducedMotion();
  const revealed = useIdleReveal(seams?.activity);
  const frame: TvFrame = {
    sportKey: "generic",
    state: "unavailable",
    courtName: "",
    match: null,
    matchClock: null,
    nextAt: null,
    standings: null,
    reducedMotion,
    qr: { scoring: null },
    health,
    labels,
  };
  return (
    <div lang={lang} className={`${tvFace.variable} tv-screen`} data-testid="tvc-unavailable" data-revealed={revealed ? "true" : "false"}>
      <TvStage frame={frame} />
      <KioskControls chrome={chrome} revealed={revealed} fullscreenEnv={seams?.fullscreen} wakeLockEnv={seams?.wakeLock} />
    </div>
  );
}

// ── the shell ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function ChannelShell({
  data,
  health,
  words,
  tvLabels,
  clockLocale,
  chrome,
  backHref,
  matchTime,
  seams,
}: Pick<ChannelScreenProps, "data" | "words" | "tvLabels" | "clockLocale" | "chrome" | "backHref" | "matchTime" | "seams"> & { health: TvHealth }): ReactElement {
  const router = useRouter();
  const reducedMotion = usePrefersReducedMotion();
  const revealed = useIdleReveal(seams?.activity);
  const rotation = useRotation(data, seams?.rotation);
  const liveClock = useLiveClock(data, seams?.clock);
  const [clock, setClock] = useState<string | null>(null);
  // What the chrome's wake lock said: the keep-awake note is the frame's to draw (in its header, where it covers nothing), so the chrome
  // reports instead of drawing one.
  const [awake, setAwake] = useState<WakeLockState | null>(null);

  useEffect(() => {
    const tick = () => setClock(clockText(new Date(), clockLocale));
    tick();
    const timer = setInterval(tick, 10_000);
    return () => clearInterval(timer);
  }, [clockLocale]);

  // `move` is the rotation's own and stable, and steps through the newest list, so a refresh never leaves the arrows on an old one.
  const { move } = rotation;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // While the screen is full, Escape means "leave full screen" and the board stays: a browser that also hands the key to the
      // page must not carry the viewer off the board with it.
      if (e.key === "Escape" && backHref !== null && !globalThis.document?.fullscreenElement) router.push(backHref);
      if (e.key === "ArrowRight") move(1);
      if (e.key === "ArrowLeft") move(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, backHref, move]);

  const { turn, leaving } = rotation;
  // Reduced motion cuts: no old scene is held, and no line crosses.
  const changing = leaving !== null && !reducedMotion;
  const draw = (of: Turn, from: ChannelData) => (
    <TurnScene turn={of} data={from} words={words} tvLabels={tvLabels} health={health} reducedMotion={reducedMotion} liveClock={liveClock} matchTime={matchTime} />
  );
  return (
    // A div: the frame holds the screen's one `main` (a landmark inside a landmark fails axe).
    <div lang={data.locale} className={`${tvFace.variable} tv-screen tvc-root`} data-testid="tvc-screen" data-revealed={revealed ? "true" : "false"}>
      <TvStageShell>
        <ChannelFrame
          data={rotation.data}
          turn={turn}
          rail={railOf(turn, rotation.list)}
          words={words}
          clock={clock}
          health={health}
          reducedMotion={reducedMotion}
          back={
            backHref === null ? undefined : (
              <Link href={backHref} aria-label={words.exit} className="tvc-back" data-testid="tvc-back">
                <ArrowLeft aria-hidden="true" className="tvc-back-icon" strokeWidth={2} />
                <span>{words.back}</span>
              </Link>
            )
          }
          note={
            awake === "unsupported" ? (
              <p className="tvc-note" data-testid="tv-wake-note" role="status">
                {chrome.wakeLockUnsupported}
              </p>
            ) : undefined
          }
        >
          {/* The scene that is leaving keeps the key it had as the current one, so it is not rebuilt as it goes. */}
          {changing ? (
            <div key={`s${leaving.scene}`} className="tvc-turn tvc-turn-out" aria-hidden="true" data-testid="tvc-turn-out" data-turn={leaving.turn.key}>
              {draw(leaving.turn, leaving.data)}
            </div>
          ) : null}
          <div key={`s${rotation.scene}`} className={changing ? "tvc-turn tvc-turn-in" : "tvc-turn"} data-testid="tvc-turn" data-turn={turn.key}>
            {draw(turn, rotation.data)}
          </div>
          {changing ? <span className="tvc-net" aria-hidden="true" data-testid="tvc-net" /> : null}
        </ChannelFrame>
      </TvStageShell>
      <KioskControls chrome={chrome} revealed={revealed} fullscreenEnv={seams?.fullscreen} wakeLockEnv={seams?.wakeLock} reportAwake={setAwake} />
    </div>
  );
}

// ── one turn's scene ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TurnSceneProps {
  turn: Turn;
  data: ChannelData;
  words: ChannelWords;
  tvLabels: TvLabels;
  health: TvHealth;
  reducedMotion: boolean;
  liveClock: LiveClock;
  matchTime: boolean;
}

/** The scene a turn is, drawn from `data`: the slide, crown, match or start the turn names. Nothing where a refresh has taken it
 *  away (the shell keeps the answer that held it for as long as its turn lasts, so this is the guard, not the path). */
export function TurnScene({ turn, data, words, tvLabels, health, reducedMotion, liveClock, matchTime }: TurnSceneProps): ReactElement | null {
  const deck = data.divisions.find((d) => d.divisionId === turn.divisionId);
  switch (turn.kind) {
    case "champion":
      return deck?.crown ? <ChampionScene crown={deck.crown} divisionName={deck.divisionName} words={words} /> : null;
    case "table": {
      const slide = slideOfTurn(data, turn);
      return slide?.kind === "standings" ? <TableScene slide={slide} words={words} /> : null;
    }
    case "upnext": {
      const slide = slideOfTurn(data, turn);
      return slide?.kind === "fixtures" && deck !== undefined ? <UpNextScene slide={slide} words={words} locale={data.locale} timeZone={deck.timeZone} /> : null;
    }
    case "results": {
      const slide = slideOfTurn(data, turn);
      return slide?.kind === "fixtures" ? <ResultsScene slide={slide} words={words} /> : null;
    }
    case "bracket": {
      const part = bracketTurnOf(data, turn);
      return part === undefined ? null : <BracketScene turn={part} words={words} />;
    }
    case "live": {
      const live = data.live.find((l) => `live:${l.match.fixtureId}` === turn.key);
      return live === undefined ? null : (
        <LiveSlot live={live} data={data} liveClock={liveClock} matchTime={matchTime} words={words} tvLabels={tvLabels} health={health} reducedMotion={reducedMotion} />
      );
    }
    case "holding": {
      const startsAt = holdingStartsAt(data);
      // The zone of the deck that starts first: a hall reads its own clock.
      const zone = (data.divisions.find((d) => d.firstStartsAt === startsAt) ?? data.divisions[0])?.timeZone ?? "UTC";
      return <HoldingScene competitionName={data.competitionName} startsAt={startsAt} words={words} locale={data.locale} timeZone={zone} />;
    }
  }
}

// ── a match in play ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface LiveSlotProps {
  live: ChannelLive;
  /** The answer the match is drawn from. */
  data: ChannelData;
  liveClock: LiveClock;
  matchTime: boolean;
  words: ChannelWords;
  tvLabels: TvLabels;
  health: TvHealth;
  reducedMotion: boolean;
}

/** A live match under the frame. It is a component of its own so its clock state lives as long as the scene is on screen. A public
 *  screen (`matchTime` false) hands the scene no clock facts, no running time and no sport clock: nothing there can tell a hall
 *  how long a match has been going. */
export function LiveSlot({ live, data, liveClock, matchTime, words, tvLabels, health, reducedMotion }: LiveSlotProps): ReactElement {
  const { now } = liveClock;
  // The screen's own time when this scene came up: what the sport's clock counts from. Kept for the scene's life, as `useMatchClock` keeps its.
  const [mountedAt] = useState(() => now());
  const [tick, setTick] = useState(mountedAt);
  const counting = matchTime && live.match.elapsed !== null;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setTick(now()), 1000);
    return () => clearInterval(timer);
  }, [counting, now]);
  const at = mountedAt + liveClock.lead;
  const matchClock = useCourtClock({
    facts: matchTime ? live.match.clock : null,
    fixtureId: live.match.fixtureId,
    sportKey: live.sportKey,
    serverTime: Number.isFinite(at) ? new Date(at).toISOString() : null,
    receivedAt: mountedAt,
    msg: (key, vars) => t(words.clock, key, vars),
  });
  const elapsed = matchTime ? elapsedNow(liveClock, live, Math.max(tick, mountedAt), data) : null;
  return (
    <LiveScene
      live={{ ...live, match: { ...live.match, elapsed, clock: matchTime ? live.match.clock : null } }}
      tvLabels={tvLabels}
      locale={data.locale}
      matchClock={matchClock}
      health={health}
      reducedMotion={reducedMotion}
      Board={designFor(live.sportKey).Board}
    />
  );
}
