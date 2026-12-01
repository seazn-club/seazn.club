// W6 app PR B, Task 10 (X-DE-9; R24 picks 1 and 2): the two small pure readers the grand-final control stands on. Client-safe, no server import.
//
//   `bracketResetOf`  a stage's stored setting: `config.bracketReset === true` is "Reset if needed", anything else is "Single match". The default
//                     is NEVER applied on read (RB6-G2): a stage stored before the default has no key and stays a Single match. A new stage is
//                     stored `true` once, at create (the server's door, the builder's template draft).
//   `resetSlotOf`     the slot a stage's reset row holds, read off the stage's own fixtures before a flip to Single match removes the row. The PATCH
//                     answer carries only the removed row's id (`released_slot.fixture_id`); the words the organiser reads ("Sat 5 Dec, 17:45,
//                     Court 1") are the card's own, taken while the row is still on the page.
import { RESET_EXT_KEY } from "./reset-row";

/** The stored setting: "Reset if needed" (true) or "Single match" (false). Only the boolean `true` is a reset; the absent key is a Single match. */
export function bracketResetOf(config: Record<string, unknown> | null | undefined): boolean {
  return config?.bracketReset === true;
}

/** The columns `resetSlotOf` reads off a fixture row of the stage card. */
export interface ResetSlotFixture {
  id: string;
  ext_key?: string | null;
  scheduled_at: string | null;
  court_name: string | null;
  venue_name?: string | null;
}

/** The reset row's id and the words for the slot it holds (its time, then its court - or its venue when the court has no name), or null when it
 *  holds no nameable slot (unscheduled, or pinned only). Null overall when the stage has no reset row. `when` formats an ISO time in the viewer's zone. */
export function resetSlotOf(fixtures: readonly ResetSlotFixture[], when: (iso: string) => string): { fixtureId: string; label: string | null } | null {
  const reset = fixtures.find((f) => f.ext_key === RESET_EXT_KEY);
  if (reset === undefined) return null;
  const parts = [reset.scheduled_at === null ? null : when(reset.scheduled_at), reset.court_name ?? reset.venue_name ?? null].filter((p): p is string => p !== null);
  return { fixtureId: reset.id, label: parts.length === 0 ? null : parts.join(", ") };
}
