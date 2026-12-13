"use client";
// The channel's timing (hall TV slideshow, Task 6): which turn is on screen and for how long. The playlist says what comes next
// (`playlist.ts`); this holds the one timer, and what the turn on screen is drawn from while refreshes rebuild the lists under it.
//
//   a turn         -> holds its own `ms` (9 s a scene, 10 s a live match). New data does not restart it.
//   hidden tab     -> the timer is let go and no turn is queued; coming back runs the rest of the turn that was on screen.
//   a refresh that removes what is on screen -> the turn keeps being drawn from the last answer that held it, until it ends.
//   a change       -> what is leaving is named for `NET_MS`, while the net line crosses (`channel.css`). A one-turn playlist coming
//                     round is no change.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BROWSER_VISIBILITY, type TvVisibility } from "../core/use-tv-live";
import { playlistOf, START, step, type Cursor, type Playlist, type Turn } from "./playlist";
import type { ChannelData } from "./types";

/** The net line's crossing. `channel.css` animates over the same time. */
export const NET_MS = 600;

export interface LeavingScene {
  turn: Turn;
  data: ChannelData;
  scene: number;
}

export interface Rotation {
  turn: Turn;
  /** Counts every step, a one-turn playlist's coming round included. */
  seq: number;
  /** Counts the changes of what is on screen: the key the screen draws a scene under. */
  scene: number;
  /** What the turn on screen is drawn from. */
  data: ChannelData;
  /** The newest answer's playlist. */
  list: Playlist;
  leaving: LeavingScene | null;
  move: (by: 1 | -1) => void;
}

export interface RotationSeams {
  visibility?: TvVisibility;
}

interface At {
  cursor: Cursor;
  turn: Turn;
  seq: number;
  scene: number;
  /** The last answer that held this turn. */
  kept: ChannelData;
  leaving: LeavingScene | null;
}

const holds = (list: Playlist, turn: Turn): boolean => list.main.some((t) => t.key === turn.key) || list.live.some((t) => t.key === turn.key);

const notHidden = () => false;

export function useRotation(data: ChannelData, seams?: RotationSeams): Rotation {
  const list = useMemo(() => playlistOf(data), [data]);
  const [visibility] = useState(() => seams?.visibility ?? BROWSER_VISIBILITY);
  const [at, setAt] = useState<At>(() => ({ ...step(START, playlistOf(data), 1), seq: 0, scene: 0, kept: data, leaving: null }));
  const present = holds(list, at.turn);
  if (present && at.kept !== data) setAt((was) => ({ ...was, kept: data }));

  // What a timer or a key press steps through: the newest answer, never the one its effect was made with.
  const latest = useRef({ list, data });
  useEffect(() => {
    latest.current = { list, data };
  }, [list, data]);

  const move = useCallback((by: 1 | -1) => {
    setAt((was) => {
      const next = step(was.cursor, latest.current.list, by);
      const changed = next.turn.key !== was.turn.key;
      return {
        cursor: next.cursor,
        turn: next.turn,
        seq: was.seq + 1,
        scene: changed ? was.scene + 1 : was.scene,
        kept: latest.current.data,
        leaving: changed ? { turn: was.turn, data: was.kept, scene: was.scene } : null,
      };
    });
  }, []);

  const hidden = useSyncExternalStore(visibility.subscribe, visibility.hidden, notHidden);
  // How much of the turn on screen has already been seen: kept across a hidden spell.
  const seen = useRef({ seq: 0, ms: 0 });
  const { seq, leaving } = at;
  const turnMs = at.turn.ms;
  useEffect(() => {
    if (hidden) return;
    if (seen.current.seq !== seq) seen.current = { seq, ms: 0 };
    const turn = seen.current;
    // A monotonic clock: a TV whose own clock is set mid-turn must not shorten or hold the turn.
    const startedAt = performance.now();
    const timer = setTimeout(() => move(1), Math.max(0, turnMs - turn.ms));
    return () => {
      clearTimeout(timer);
      turn.ms += performance.now() - startedAt;
    };
  }, [seq, turnMs, hidden, move]);

  useEffect(() => {
    if (leaving === null) return;
    const timer = setTimeout(() => setAt((was) => (was.leaving === leaving ? { ...was, leaving: null } : was)), NET_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  return { turn: at.turn, seq, scene: at.scene, data: present ? data : at.kept, list, leaving, move };
}
