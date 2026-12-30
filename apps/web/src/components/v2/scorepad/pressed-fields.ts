// What a scorer PRESSED, told apart from what the pad filled in around it. The double-submit guard (`admitAction`, use-pad-pipeline.ts)
// compares two taps by it, because the second tap of a double press carries the NEXT value of every field the pad works out for itself.
// Only the comparison reads this: what is recorded keeps every field.

const CRICKET_BALL = ["over", "ballInOver", "striker", "nonStriker", "bowler"]; // the next ball, and who is at each end of it
const SERVER = ["server"]; // whoever serves the point after this one

/**
 * By entry, the fields the pad reads off the match and no control states. A list of what to leave OUT, so a field nobody thought of still
 * tells two entries apart: the guard may let a double press through, but never swallows a real entry. `pressed-fields.test.ts` presses every
 * sport's own controls and fails on a field that moves by itself and is not here.
 */
const PAD_FILLED: Readonly<Record<string, readonly string[]>> = {
  "cricket.ball": CRICKET_BALL,
  "cricket.superover.ball": CRICKET_BALL,
  "badminton.rally": SERVER,
  "tabletennis.rally": SERVER,
  "volleyball.rally": SERVER,
  "tennis.point": SERVER,
  // The whistle's tile names the period that comes next.
  "hockey.period.advance": ["to"],
  "icehockey.period.advance": ["to"],
  // Football's end key names the next break, and the clock says how many minutes were added.
  "football.period": ["phase", "addedMinutes"],
  // The phone's two shoot-out keys stay where they are, and are the other team's after a kick, with that team's player.
  "football.shootout.kick": ["by", "person"],
  "hockey.shootout.attempt": ["by", "person"],
  "icehockey.shootout.attempt": ["by", "person"],
  // What kind of goal it is comes from who is on the ice, and a goal can change that.
  "icehockey.goal": ["kind"],
  // The phone's Swap colours key gives White to whoever has Black, and that is the other one after a swap.
  "boardgame.pairing": ["white"],
};

/** An entry's payload without what the pad filled in. */
export function pressedFields(type: string, payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  // `at` is the match clock at the tap, in whole seconds, on any entry that takes one: a double press can straddle a second. On the clock's
  // own entry it is the very thing the scorer set, and + is tapped quickly on purpose.
  const clocks = type.endsWith(".clock");
  const filled = PAD_FILLED[type] ?? [];
  return Object.fromEntries(Object.entries(payload).filter(([field]) => !filled.includes(field) && (clocks || field !== "at")));
}
