"use client";

// R2006 (owner ruling 2026-10-19, "Option C"): the fixture's stored score preferences on the organiser's panel — the
// stream mode (the score by default, "Camera only" the organiser's opt-out), and — as DATA only, until T7b drops it —
// the stored delay. Per-sport overlay T7 (R26, R27): the score style is gone (a sport has one design) and so are Score
// timing's controls and the running session's read-only summary; nothing here edits the delay.
//
//  - `useStreamPrefs` holds them as the panel shows them: seeded from the page's read (StreamPanelContext
//    `streamPrefs`), each change shown at once and saved through the ONE settings route (PUT …/stream-settings, a body
//    naming only that field). Every page read and every save's answer is folded in by the settings row's `revision`
//    (PR #989 confirm N1): a field takes a read only when it is NEWER than the one the field last took. The panel
//    therefore converges on the server's LAST write — the value the phone's start and the automatic start will read —
//    even when that is an older save whose write happened to commit last; a refresh that left the server before a
//    save landed cannot put the older value back. Until the newest save of a field settles, the field shows the
//    organiser's own choice (m3); a newest save that fails shows what the server is known to hold now, and says so.
import { useReducer, useRef, useState } from "react";
import { apiV1 } from "@/lib/client-v1";
import type { StreamPrefs, StreamPrefsRead } from "@/lib/stream-settings";

export type PrefKey = keyof StreamPrefs;

const PREF_KEYS: readonly PrefKey[] = ["streamMode", "overlayDelayMs"];
const NONE_IN_FLIGHT: Readonly<Record<PrefKey, number>> = { streamMode: 0, overlayDelayMs: 0 };

/** What the panel knows of the stored preferences, folded from every READ it has seen — the page's reads and each save's
 *  answer (an answer is a read of the whole row) — field by field: a field takes a read's value only when that read is
 *  strictly NEWER (`revision`) than the one the field last took. PR #989 confirm N1: values alone cannot order a read
 *  against a save already settled — a refresh that left the server before a save landed can carry that field's OLDER
 *  value and still differ from the page's previous read. */
interface PrefsState {
  /** What the panel shows: `known`, except a field with a save in flight shows the organiser's own newer choice. */
  shown: StreamPrefs;
  known: { [K in PrefKey]: { value: StreamPrefs[K]; revision: number } };
  inFlight: Record<PrefKey, number>;
  /** The page read last folded in — a new one is noticed in render, against this. */
  seen: StreamPrefsRead;
}

/** A read's revision as an order: no row yet is older than any write. */
const order = (revision: number | null): number => revision ?? Number.NEGATIVE_INFINITY;

const knownFrom = (read: StreamPrefsRead): PrefsState["known"] => ({
  streamMode: { value: read.streamMode, revision: order(read.revision) },
  overlayDelayMs: { value: read.overlayDelayMs, revision: order(read.revision) },
});

/** Fold one read into `known`: each field it is newer for takes its value. */
function foldRead(known: PrefsState["known"], read: StreamPrefsRead): PrefsState["known"] {
  const at = order(read.revision);
  const next = { ...known };
  for (const k of PREF_KEYS) if (at > known[k].revision) (next as Record<PrefKey, unknown>)[k] = { value: read[k], revision: at };
  return next;
}

/** Show `known` for every field with no save in flight. */
function settledShown(shown: StreamPrefs, known: PrefsState["known"], inFlight: Record<PrefKey, number>): StreamPrefs {
  const next = { ...shown };
  for (const k of PREF_KEYS) if (inFlight[k] === 0) (next as Record<PrefKey, unknown>)[k] = known[k].value;
  return next;
}

type PrefsAction =
  | { type: "read"; read: StreamPrefsRead }
  | { type: "start"; key: PrefKey; value: StreamPrefs[PrefKey] }
  | { type: "settled"; key: PrefKey; newest: boolean; ok: boolean; answer: StreamPrefsRead | null };

function prefsReducer(state: PrefsState, action: PrefsAction): PrefsState {
  switch (action.type) {
    case "read": {
      const known = foldRead(state.known, action.read);
      return { ...state, seen: action.read, known, shown: settledShown(state.shown, known, state.inFlight) };
    }
    case "start": {
      const inFlight = { ...state.inFlight, [action.key]: state.inFlight[action.key] + 1 };
      return { ...state, inFlight, shown: { ...state.shown, [action.key]: action.value } };
    }
    case "settled": {
      const { key, newest, ok, answer } = action;
      const inFlight = { ...state.inFlight, [key]: state.inFlight[key] - 1 };
      const known = answer ? foldRead(state.known, answer) : state.known;
      const shown = settledShown(state.shown, known, inFlight);
      // The newest save of a field decides what it shows, even while an older one is still out. On success, that is the
      // newest the server is known to hold (its answer, or a read written after it). On failure, it is whatever the
      // server is now known to hold (the latest read, or an earlier save that landed), never the value from before the
      // save began once a newer read has arrived. A success with no answer (none in this route's contract) keeps the
      // organiser's choice on screen.
      if (newest) (shown as Record<PrefKey, unknown>)[key] = ok && answer === null ? state.shown[key] : known[key].value;
      return { ...state, inFlight, known, shown };
    }
  }
}

/** The panel's copy of the stored preferences, and one saver per field. `failed` names the field whose last save did
 *  not land (it shows the stored value again); a later save of any field clears it. */
export function useStreamPrefs(fixtureId: string, initial: StreamPrefsRead) {
  const [state, dispatch] = useReducer(prefsReducer, initial, (read): PrefsState => ({
    shown: { streamMode: read.streamMode, overlayDelayMs: read.overlayDelayMs },
    known: knownFrom(read),
    inFlight: NONE_IN_FLIGHT,
    seen: read,
  }));
  const [failed, setFailed] = useState<PrefKey | null>(null);
  // Each field's newest save — read only in a save's own answer, so an older answer can tell it was overtaken.
  const seq = useRef<Record<PrefKey, number>>({ ...NONE_IN_FLIGHT });
  // A newer page read is folded in render against the read last seen, never by an effect (m3).
  if (initial.revision !== state.seen.revision || PREF_KEYS.some((k) => initial[k] !== state.seen[k])) {
    dispatch({ type: "read", read: initial });
  }
  // ONE write of one or more fields (a body naming only those): each field is its own save for the fold — its own sequence number,
  // its own in-flight count, its own settle — while the request is one.
  const saveMany = (patch: Partial<StreamPrefs>) => {
    // No "same value" guard here (m4): every caller offers only a change — the mode controls exist only for the mode not in force.
    const keys = (Object.keys(patch) as PrefKey[]).filter((k) => PREF_KEYS.includes(k));
    const ns = keys.map((k) => ++seq.current[k]);
    for (const k of keys) dispatch({ type: "start", key: k, value: patch[k] as StreamPrefs[PrefKey] });
    setFailed(null);
    void apiV1<StreamPrefsRead>(`/api/v1/fixtures/${fixtureId}/stream-settings`, { method: "PUT", json: patch }).then(
      (answer) => {
        keys.forEach((k, i) => {
          const read = answer && k in answer && "revision" in answer ? answer : null;
          dispatch({ type: "settled", key: k, newest: seq.current[k] === ns[i], ok: true, answer: read });
        });
      },
      () => {
        keys.forEach((k, i) => {
          const newest = seq.current[k] === ns[i];
          dispatch({ type: "settled", key: k, newest, ok: false, answer: null });
          // An overtaken save that fails says nothing: the newer choice is the one on screen and in flight.
          if (newest) setFailed(k);
        });
      },
    );
  };
  const save = <K extends PrefKey>(key: K, value: StreamPrefs[K]) => saveMany({ [key]: value } as Partial<StreamPrefs>);
  return { prefs: state.shown, failed, save, saveMany };
}
