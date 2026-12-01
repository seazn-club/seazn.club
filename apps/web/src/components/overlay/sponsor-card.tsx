"use client";
// R4 sponsors on stream, S7 — the sponsor card's face and the scene carousel (spec 2026-10-27 §3.4, §3.5).
//
// THE CARD is one component for every look. The design places it in the slot it declares for the look
// (`SportDesign.sponsorSlots`) and the card fills that slot. The look comes from the sponsor's TIER (per-sport overlay
// T4, R10): a lower third (silver) reads as one row — logo, then name over the short link; a banner (title and gold, and
// every carousel showing) stacks them; a chip (partner) is the lower third's row, compact. House
// theme: the scorebug's own board and ink, and its 8 px LED rail on the leading edge. What it prints is data, never copy
// — the sponsor's name and, when the card carries a short code, `seazn.club/s/<code>` (owner ruling R7) — so it owes the
// dictionaries nothing.
//
// THE CAROUSEL rotates the TICKED cards on the scenes `SPONSOR_CAROUSEL_SCENES` names (`overlay-scenes.ts`): title
// first, then gold, then the rest in resolve order, `SCENE_CAROUSEL_MS` each, in the banner slot. It yields to any
// moment on air — one card at a time — and hands each showing to its sink as a proof-of-play pair with
// `source: "scene"` (the compositor's console line, or the phone's airing report and card word: sponsor airtime T4b).
// Like the moment queue, every rule is a pure function here (`carouselStep`, `trackCarousel`) and the component is a
// reducer, ONE `setTimeout` to the next deadline, and the sink.
import { useEffect, useReducer, useRef } from "react";
import {
  sponsorLine,
  type SponsorAiringAccept,
  type SponsorLineBuilder,
  type SponsorStartBody,
} from "@/lib/overlay-compositor";
import type { SponsorAiringSink } from "./sponsor-airing-sink";
import { sponsorShortLinkText } from "@/lib/sponsor-clicks";
import { SCENE_CAROUSEL_MS, type SponsorCard, type SponsorStyle } from "@/lib/sponsor-plan";
import type { OverlayMsg } from "@/lib/overlay-model";
import { sceneMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import type { Phase } from "./moment-queue";

/** The look every carousel showing uses: a scene is a full-screen layer, so the bigger card (spec §3.2's banner). */
export const CAROUSEL_STYLE: SponsorStyle = "banner";

/** A logo-less sponsor gets its name's first letter on the LED plate — never a broken-image box on a broadcast. */
const initialOf = (name: string): string => (Array.from(name.trim())[0] ?? "").toUpperCase();

export function SponsorCardView(p: { card: SponsorCard; style: SponsorStyle; phase: Phase }) {
  const link = sponsorShortLinkText(p.card.shortCode);
  const initial = initialOf(p.card.name);
  return (
    <div
      data-testid="ovl-sponsor-card"
      data-style={p.style}
      data-phase={p.phase}
      data-tier={p.card.tier}
      className={`ovl-sponsor-card ovl-sponsor-card--${p.phase}`}
    >
      {p.card.logoUrl ? (
        // A sponsor's logo URL is any https host the organiser uploaded to; `next/image` would need each one declared
        // in `remotePatterns`. Decorative: the name beside it says who it is.
        // eslint-disable-next-line @next/next/no-img-element
        <img className="ovl-sponsor-logo" src={p.card.logoUrl} alt="" />
      ) : (
        <span className="ovl-sponsor-mono" aria-hidden="true">
          {initial}
        </span>
      )}
      <div className="ovl-sponsor-text">
        <span className="ovl-sponsor-name">{p.card.name}</span>
        {link !== null ? (
          <span data-testid="ovl-sponsor-link" className="ovl-sponsor-link">
            {link}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Per-sport overlay T4 (R10, spec 2026-11-29 §6.5): the title sponsor's permanent lockup — "PRESENTED BY", the plate,
 *  the name. It DRAWS only: it is not an airing, logs no proof-of-play line and writes nothing (spec §9 Q1). The design
 *  places it in its declared `lockupBox` while `frame.titleSponsor` is set. */
export function TitleLockup(p: { card: SponsorCard; msg: OverlayMsg }) {
  return (
    <div data-testid="ovl-title-lockup" data-tier={p.card.tier} className="ovl-lockup">
      <span className="ovl-lockup-label">{p.msg("overlay.sponsor.presentedBy")}</span>
      {p.card.logoUrl ? (
        // As the card's: any https host the organiser uploaded to; decorative, the name beside it says who it is.
        // eslint-disable-next-line @next/next/no-img-element
        <img className="ovl-lockup-logo" src={p.card.logoUrl} alt="" />
      ) : (
        <span className="ovl-lockup-mono" aria-hidden="true">
          {initialOf(p.card.name)}
        </span>
      )}
      <span className="ovl-lockup-name">{p.card.name}</span>
    </div>
  );
}

/** Spec §3.4: title first, then gold — the first two of `SPONSOR_TIERS` — then every other card, each group in the
 *  order given (resolve order). The rest is NOT re-ranked by tier. Never mutates its input. */
export function carouselOrder(cards: readonly SponsorCard[]): SponsorCard[] {
  const [first, second] = SPONSOR_TIERS;
  const rank = (c: SponsorCard) => (c.tier === first ? 0 : c.tier === second ? 1 : 2);
  // `Array.prototype.sort` is stable (ES2019), so equal ranks keep their resolve order.
  return [...cards].sort((a, b) => rank(a) - rank(b));
}

/** P5: `scene:<sceneId>:<floor(startedAtMs/10000)>` — P5's 10 000 is `SCENE_CAROUSEL_MS`, the showing's own length, so
 *  two showings that start at least one showing apart never share an id. `carouselStep` holds that within one mount;
 *  ACROSS mounts (a Reconnecting re-entry, a poll with a null plan) it holds only because the stage keeps the rotation's
 *  memory (`CarouselMemory`) and every mount resumes from it — a fresh carousel at `next: 0, notBefore: null` would
 *  start again inside a bucket a cut showing had already used, under the same id and another card. */
export function carouselMomentId(scene: string, startedAtMs: number): string {
  return sceneMomentId(scene, Math.floor(startedAtMs / SCENE_CAROUSEL_MS));
}

export interface CarouselShowing {
  cardId: string;
  momentId: string;
  startedAt: number;
}
export interface CarouselState {
  /** Index, into the carousel order, of the next card to show. */
  next: number;
  /** No showing starts before this: the last one's start + `SCENE_CAROUSEL_MS`. Null before the first. */
  notBefore: number | null;
  showing: CarouselShowing | null;
  /** The last showing that ended, and whether it ran short — the end line's `cutShort`. */
  ended: { momentId: string; cutShort: boolean } | null;
}
export const CAROUSEL_INITIAL: CarouselState = { next: 0, notBefore: null, showing: null, ended: null };

/** What the carousel must not forget across a remount, held by the always-mounted stage: the next card's index, and
 *  the earliest instant a new showing may start — past the 10 s bucket of every showing already started on this page,
 *  including one still on air when the carousel unmounted (it ran short, and its bucket is spent). */
export interface CarouselMemory {
  next: number;
  notBefore: number | null;
}
export const CAROUSEL_MEMORY_INITIAL: CarouselMemory = { next: 0, notBefore: null };

/** The memory a state leaves behind. A showing on air spends its own bucket: nothing may start before its end. */
export function carouselMemoryOf(state: CarouselState): CarouselMemory {
  return {
    next: state.next,
    notBefore: state.showing !== null ? state.showing.startedAt + SCENE_CAROUSEL_MS : state.notBefore,
  };
}

/** A mount's starting state: the rotation goes on where the last mount left it. */
export function carouselResume(memory: CarouselMemory): CarouselState {
  return { ...CAROUSEL_INITIAL, next: memory.next, notBefore: memory.notBefore };
}

/** Where the stage keeps a `CarouselMemory` for the page's life: read once when a carousel mounts, written by its
 *  effects. A store with methods rather than a ref, because the mount reads it while rendering (its reducer's start). */
export interface CarouselMemoryStore {
  read(): CarouselMemory;
  write(memory: CarouselMemory): void;
}
export function carouselMemoryStore(): CarouselMemoryStore {
  let held = CAROUSEL_MEMORY_INITIAL;
  return {
    read: () => held,
    write: (memory) => {
      held = memory;
    },
  };
}
export interface CarouselInput {
  now: number;
  /** The ticked cards' ids, in `carouselOrder`. */
  order: readonly string[];
  /** A moment is on air: the carousel steps aside. */
  yielding: boolean;
  scene: string;
}

/**
 * The carousel's one rule set. A showing ends at its start + `SCENE_CAROUSEL_MS` (cutShort false), or early — the
 * carousel yields, or its card leaves the ticked set — cut short. With nothing showing, not yielding and a card to show,
 * the next card in order starts, but never before `notBefore`: so a moment that leaves 3 s into a showing does not start
 * a second showing inside the first one's 10-second id. Returns `state` itself when nothing changes.
 */
export function carouselStep(state: CarouselState, input: CarouselInput): CarouselState {
  let s = state;
  const showing = s.showing;
  if (showing !== null) {
    const due = showing.startedAt + SCENE_CAROUSEL_MS;
    const cut = input.yielding || !input.order.includes(showing.cardId);
    if (cut || input.now >= due) {
      s = { ...s, showing: null, notBefore: due, ended: { momentId: showing.momentId, cutShort: input.now < due } };
    }
  }
  const ready = s.notBefore === null || input.now >= s.notBefore;
  if (s.showing === null && !input.yielding && input.order.length > 0 && ready) {
    const i = s.next % input.order.length;
    s = {
      ...s,
      next: i + 1,
      showing: { cardId: input.order[i]!, momentId: carouselMomentId(input.scene, input.now), startedAt: input.now },
    };
  }
  return s;
}

/** When the carousel next has something to do: the showing's end, else the earliest next start; null when idle. */
export function carouselDeadline(state: CarouselState): number | null {
  if (state.showing !== null) return state.showing.startedAt + SCENE_CAROUSEL_MS;
  return state.notBefore;
}

/** The carousel's showing tracker for one committed state — `trackSponsorQueue`'s twin. `onAir` is the showing whose
 *  start has been handed to the sink and whose end has not; returns the id now tracked. */
export function trackCarousel(onAir: string | null, state: CarouselState, at: string, accept: SponsorAiringAccept): string | null {
  const showing = state.showing;
  let tracked = onAir;
  if (tracked !== null && tracked !== (showing?.momentId ?? null)) {
    // A showing that left without the reducer saying how ran short.
    const cutShort = state.ended?.momentId === tracked ? state.ended.cutShort : true;
    accept({ kind: "end", body: { momentId: tracked, at, cutShort } });
    tracked = null;
  }
  if (tracked === null && showing !== null) {
    const start: SponsorStartBody = {
      momentId: showing.momentId,
      cardId: showing.cardId,
      style: CAROUSEL_STYLE,
      source: "scene",
      breakKind: null,
      at,
    };
    // A start the sink drops is never tracked, so no end can follow it: S8 sees neither half of the pair.
    if (accept({ kind: "start", body: start })) tracked = showing.momentId;
  }
  return tracked;
}

/** The compositor's form of `trackCarousel`: each event as its console line. */
export function carouselLines(
  onAir: string | null,
  state: CarouselState,
  at: string,
  build: SponsorLineBuilder = sponsorLine,
): { onAir: string | null; lines: string[] } {
  const lines: string[] = [];
  const next = trackCarousel(onAir, state, at, (e) => {
    const line = build(e.kind, e.body);
    if (line === null) return false;
    lines.push(line);
    return true;
  });
  return { onAir: next, lines };
}

const reduce = (state: CarouselState, input: CarouselInput) => carouselStep(state, input);

/** The carousel's reducer and its ONE timer, armed to `carouselDeadline` (as `useMomentQueue`'s). A fresh card array
 *  arrives with every poll, so the effects key on `key` (the ids), never the array. The reducer starts from the stage's
 *  `memory` and writes it back on every state, so a remount resumes the rotation instead of restarting it. */
function useCarousel(
  order: readonly string[],
  key: string,
  yielding: boolean,
  scene: string,
  memory: CarouselMemoryStore,
): CarouselState {
  const [state, dispatch] = useReducer(reduce, memory, (m) => carouselResume(m.read()));
  useEffect(() => {
    memory.write(carouselMemoryOf(state));
  }, [memory, state]);
  useEffect(() => {
    const now = Date.now();
    dispatch({ now, order, yielding, scene });
    // `order` is read from the closure and deliberately not a dependency — `key` is its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, yielding, scene]);
  const deadline = carouselDeadline(state);
  useEffect(() => {
    if (deadline === null) return;
    const timer = setTimeout(() => dispatch({ now: Date.now(), order, yielding, scene }), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline, key, yielding, scene]);
  return state;
}

export function SponsorCarousel(p: {
  cards: readonly SponsorCard[];
  scene: string;
  /** Where each showing's start and end go: the compositor's console, the phone's report, or null (a preview, an OBS page:
   *  it rotates and says nothing). The stage picks it by host (`core/overlay-core.tsx`). */
  sink: SponsorAiringSink | null;
  yielding: boolean;
  /** The rotation's memory across mounts, owned by the always-mounted stage (`carouselMemoryStore()`). */
  memory: CarouselMemoryStore;
}) {
  const ordered = carouselOrder(p.cards);
  const order = ordered.map((c) => c.id);
  const state = useCarousel(order, order.join(","), p.yielding, p.scene, p.memory);

  // Proof of play, to the sink. A mutable box the effects own: read and written only inside them.
  const sink = p.sink;
  const live = useRef<{ onAir: string | null; sink: SponsorAiringSink | null }>({ onAir: null, sink: null });
  useEffect(() => {
    const box = live.current;
    box.sink = sink;
    if (sink === null) return;
    box.onAir = trackCarousel(box.onAir, state, new Date().toISOString(), sink.accept);
  }, [sink, state]);
  // The scene leaves mid-showing (the carousel unmounts): that showing ran short.
  useEffect(() => {
    const box = live.current;
    return () => {
      if (box.onAir === null || box.sink === null) return;
      box.sink.accept({ kind: "end", body: { momentId: box.onAir, at: new Date().toISOString(), cutShort: true } });
      box.onAir = null;
    };
  }, []);

  if (p.yielding || state.showing === null) return null;
  const card = ordered.find((c) => c.id === state.showing!.cardId);
  if (card === undefined) return null;
  // Keyed on the showing, so each card mounts afresh and its fold-in runs.
  return <SponsorCardView key={state.showing.momentId} card={card} style={CAROUSEL_STYLE} phase="in" />;
}
