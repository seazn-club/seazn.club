"use client";
// "I pressed in time", kept across a reload. The server takes a press that ARRIVED before the limit for up to PRESS_CHECK_MS after it,
// but its snapshot does not say that one did (`extra.youReady` is the end of the check). A player whose browser blocked the camera is
// told to reload, and comes back past the limit: without this the page would not know that it still has a press to repeat.
//
// sessionStorage: the memory is this tab's, and ends with it. It decides only what the PAGE asks for. The server has its own record of
// what arrived and when, and refuses a press that did not come in time (room-ready.ts). A browser that refuses storage loses the memory
// and nothing else.
import type { Colour } from "./room-snapshot";

/** `you` tells two players apart whose links were opened in one tab; `at` is the tap, on the server's clock. */
export type RememberedPress = { gameNo: number; you: Colour; at: number };

type PressStorage = Pick<Storage, "getItem" | "setItem">;
const tabStorage = (): PressStorage | null => (typeof sessionStorage === "undefined" ? null : sessionStorage);
const keyOf = (fixtureId: string) => `seazn:match-room:press:${fixtureId}`;

export function rememberPress(fixtureId: string, press: RememberedPress, storage: () => PressStorage | null = tabStorage): void {
  try {
    storage()?.setItem(keyOf(fixtureId), JSON.stringify(press));
  } catch {
    // Storage refused: the page still has the press, until it is reloaded.
  }
}

export function recallPress(fixtureId: string, storage: () => PressStorage | null = tabStorage): RememberedPress | null {
  try {
    const raw = storage()?.getItem(keyOf(fixtureId));
    const p = raw ? (JSON.parse(raw) as Partial<RememberedPress> | null) : null;
    if (typeof p?.gameNo !== "number" || typeof p.at !== "number" || (p.you !== "white" && p.you !== "black")) return null;
    return { gameNo: p.gameNo, you: p.you, at: p.at };
  } catch {
    return null;
  }
}
