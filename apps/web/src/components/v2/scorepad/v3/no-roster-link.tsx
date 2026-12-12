"use client";
// P0 (staging match #1): "No roster available yet." was a dead end. A match started with no lineup saved left the
// organiser on a pad that could not name an opener, with the sentence and nothing to do about it.
//
// This is the "something to do": a button drawn BESIDE that sentence, wherever the pad says it, that opens the console's
// Lineup panel. It exists only where the surrounding chrome can honour it. The fixture console provides the link
// (`ScorePad`'s `onOpenLineup`, only while a side's lineup can still be saved: `lineupSaveRefusal`,
// lib/lineup-late-save.ts); a device link's pad has no Lineup panel and provides nothing, so it draws nothing.
//
// A React context rather than a prop threaded through the host, the skins, the sheets and the dock: the sentence is drawn
// at five unrelated depths (the strip's picker, the guided sheet, the swap sheet, the action form, the dock), and a
// handler that has to reach all of them by hand is a handler that one of them forgets. Each site renders
// `<NoRosterLink />` as a SIBLING of its sentence, never inside it, so the sentence's own element (and every test that
// reads it) is exactly what it was.
import { createContext, useContext } from "react";

export interface PadLineupLink {
  /** The button's words, already in the reader's language (the provider owns the dictionary). */
  readonly label: string;
  /** Open the console's Lineup panel. */
  readonly onOpen: () => void;
}

/** `null` = nothing can open a lineup from here (a device link's pad, a viewer, a match whose lineups are all locked). */
export const PadLineupLinkContext = createContext<PadLineupLink | null>(null);

export function NoRosterLink() {
  const link = useContext(PadLineupLinkContext);
  if (link === null) return null;
  return (
    <button
      type="button"
      data-testid="pad-open-lineup"
      onClick={link.onOpen}
      style={{ minHeight: 44 }}
      className="mt-1 min-w-0 max-w-full break-words rounded-full border border-violet-300 bg-white px-4 text-sm font-medium text-violet-700 transition-colors hover:bg-violet-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400"
    >
      {link.label}
    </button>
  );
}
