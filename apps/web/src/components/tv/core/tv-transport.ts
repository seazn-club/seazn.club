// The hall TV's live I/O edges, as the hook's DEFAULT dependencies (`use-tv-live.ts` accepts them, so a test hands it fakes). Sport-free:
// one read of the view endpoint, one realtime channel for what the screen shows. Neither runs on a timer of its own except the
// connectors' keepalive, a heartbeat on the open socket that is never a read.
//
//   court  -> the fixture on the court: `fixture:{id}`, by the PUBLIC fixture token door (`/api/v1/public/fixtures/{id}/realtime-token`),
//             through the overlay's own channel connector (its token keeper, its replacement of a server-closed channel, its keepalive);
//   wall   -> every division its courts touch: `division:{id}` by the competition's division door (`tv-division-channel.ts`).
//
// A connector REJECTS when no channel can be had (the door refused: a private competition, a quick match, an org without `realtime`,
// no Supabase env). The hook then polls: push is a courtesy to the screen, never a precondition.
import { fetchPublicRealtimeToken, type PublicRealtimeToken } from "@/components/public-site/live-score-data";
import {
  createOverlayChannelConnector,
  type ChannelEvents,
  type OverlayChannelDeps,
  type OverlayLiveTarget,
} from "@/components/overlay/live/overlay-live-transport";
import type { TvScoring, TvViewAnswer } from "@/server/tv/view-endpoint";
import { createTvCourtConnector } from "./tv-court-channel";
import { asTvConnect, connectTvDivisions } from "./tv-division-channel";

export type { ChannelEvents as TvChannelEvents };

/** What a screen listens to: a court's current fixture and the divisions it plays (`court`: both, or either alone as `fixture` /
 *  `divisions`), or the divisions a wall's courts touch. */
export type TvTarget =
  | { kind: "fixture"; fixtureId: string }
  | { kind: "divisions"; competitionId: string; divisionIds: readonly string[] }
  | { kind: "court"; fixtureId: string; competitionId: string; divisionIds: readonly string[] };

/** Opens the channel for `target`; resolves to its closer. Rejects when no channel can be had. `signal` ends a connect that is still
 *  waiting (a door being retried) for a screen that has gone. */
export type TvConnect = (target: TvTarget, on: ChannelEvents, signal?: AbortSignal) => Promise<() => void>;

/** One answer of the view endpoint, with the view as the screen's own type. */
export type TvAnswer<V> = { view: V; scoring: TvScoring | null; serverTime: string };
/** `signal` is the hook's deadline: it aborts a read that has taken too long, so one hung request never holds the screen's reads. */
export type TvRead<V> = (code: string, signal?: AbortSignal) => Promise<TvAnswer<V>>;

/** The endpoint's path for a screen code (`app/api/tv/[code]/view/route.ts`), asking in `lang` when given: a slideshow's words are
 *  written into its data, so its poll answers in the language its page was drawn in (a court's and a wall's carry none). */
export function tvViewPath(code: string, lang?: string): string {
  return `/api/tv/${encodeURIComponent(code)}/view${lang === undefined ? "" : `?lang=${encodeURIComponent(lang)}`}`;
}

/** A well-formed scoring link: the pad's path, the only thing a screen turns into a QR. */
const SCORING_PATH = /^\/score\/[A-Za-z0-9_-]+$/;

/** One read of the view endpoint. Any non-200, a body that is not the endpoint's, or a scoring path that is not the pad's is a FAILED
 *  read (the screen keeps what it has and the hook's ladder tries again), never a half-applied one. */
export async function readTvView(code: string, signal?: AbortSignal, opts: { lang?: string | undefined } = {}): Promise<TvViewAnswer> {
  const res = await fetch(tvViewPath(code, opts.lang), { cache: "no-store", credentials: "same-origin", headers: { accept: "application/json" }, signal });
  if (!res.ok) throw new Error(`tv view ${res.status}`);
  const body = (await res.json()) as { ok?: unknown; data?: { view?: { state?: unknown }; scoring?: unknown; serverTime?: unknown } } | null;
  const data = body?.data;
  if (body?.ok !== true || !data || typeof data.view !== "object" || data.view === null || typeof data.view.state !== "string") throw new Error("tv view: not the endpoint's answer");
  if (typeof data.serverTime !== "string" || Number.isNaN(Date.parse(data.serverTime))) throw new Error("tv view: no server time");
  let scoring: TvScoring | null = null;
  if (data.scoring !== null && data.scoring !== undefined) {
    const s = data.scoring as { fixtureId?: unknown; path?: unknown };
    if (typeof s.fixtureId !== "string" || s.fixtureId === "" || typeof s.path !== "string" || !SCORING_PATH.test(s.path)) throw new Error("tv view: a scoring link that is not the pad's");
    scoring = { fixtureId: s.fixtureId, path: s.path };
  }
  return { view: data.view as TvViewAnswer["view"], scoring, serverTime: data.serverTime };
}

/** The fixture channel: the overlay's connector (token keeper, replacement of a closed channel, keepalive), minting by the PUBLIC token
 *  door with no purpose and no key: a spectator's own grant. The door refuses unless the competition is public and the org has
 *  `realtime`; the refusal rejects the connect and the screen polls. */
export function createTvFixtureConnector(deps: {
  mint: (fixtureId: string) => Promise<PublicRealtimeToken>;
  client: OverlayChannelDeps["client"];
  now: OverlayChannelDeps["now"];
}): TvConnect {
  const connect = createOverlayChannelConnector({
    mint: (target: OverlayLiveTarget) => deps.mint(target.fixtureId),
    client: deps.client,
    now: deps.now,
  });
  return (target, on) => {
    if (target.kind !== "fixture") return Promise.reject(new Error("tv: not a fixture target"));
    return connect({ fixtureId: target.fixtureId, host: "browser" }, on);
  };
}

const connectTvFixture = createTvFixtureConnector({
  mint: (fixtureId) => fetchPublicRealtimeToken(fixtureId),
  // The FIXTURE family's own client, as the overlay and `use-live-fixture` do: `setAuth` is socket-wide.
  client: async () => (await import("@/lib/supabase-browser")).realtimeClient("fixture"),
  now: () => Date.now(),
});

const connectTvDivisionsOnly = asTvConnect(connectTvDivisions);
const connectTvCourt = createTvCourtConnector({ fixture: connectTvFixture, divisions: connectTvDivisionsOnly });

/** The browser's connector: by target kind. */
export const connectTv: TvConnect = (target, on, signal) =>
  target.kind === "fixture" ? connectTvFixture(target, on, signal) : target.kind === "court" ? connectTvCourt(target, on, signal) : connectTvDivisionsOnly(target, on, signal);
