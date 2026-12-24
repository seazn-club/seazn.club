"use client";

// Does this viewport get the app-style phone pad? Below `md` wide and at least 440px high: a phone on its side is too short for
// the keys and keeps today's layout.
//
// It is decided again when the WIDTH changes. An on-screen keyboard makes the window shorter and nothing else, and it must
// not swap the layout under a scorer who is typing. So the last decision is remembered (`current`, below) and looked at again on
// `resize`. A window that was too short is looked at again when it gets taller too: a turned phone can report its new width before
// its new height, and a split screen can be dragged. A media query, as in `useIsPhone` (scorebug.tsx) and `useMdUp`, has no memory and would swap.
import { useSyncExternalStore } from "react";

/** Tailwind's `md`: the pad's `max-md:` classes stop applying here. */
const MD_WIDTH = 768;
const MIN_PHONE_HEIGHT = 440;

interface PhoneMode {
  width: number;
  phone: boolean;
}

export function isPhoneViewport(width: number, height: number): boolean {
  return width < MD_WIDTH && height >= MIN_PHONE_HEIGHT;
}

/** The decision for this window size, given the last one. Same width: a phone stays a phone, whatever the height did. */
export function nextPhoneMode(prev: PhoneMode | null, width: number, height: number): PhoneMode {
  const phone = isPhoneViewport(width, height);
  if (prev !== null && prev.width === width && (prev.phone || !phone)) return prev;
  return { width, phone };
}

/** The last decision, shared by every reader so they can never disagree. Dropped when nobody is listening any more: nothing
 *  would keep it up to date, and the next pad has to decide from the window it opens in. */
let current: PhoneMode | null = null;
let listening = 0;

function decide(): PhoneMode {
  current = nextPhoneMode(current, window.innerWidth, window.innerHeight);
  return current;
}

function subscribe(onChange: () => void): () => void {
  const onResize = () => {
    decide();
    onChange();
  };
  listening += 1;
  // The window may have been resized between the first render and here. React reads the snapshot again right after this.
  decide();
  window.addEventListener("resize", onResize);
  return () => {
    window.removeEventListener("resize", onResize);
    listening -= 1;
    if (listening === 0) current = null;
  };
}

function readLive(): "phone" | "wide" {
  return (current ?? decide()).phone ? "phone" : "wide";
}

function readOnServer(): "unknown" {
  return "unknown";
}

/** "unknown" on the server and in the first render of a page the server sent, which must match its markup. */
export function usePhonePad(): "unknown" | "phone" | "wide" {
  return useSyncExternalStore<"unknown" | "phone" | "wide">(subscribe, readLive, readOnServer);
}
