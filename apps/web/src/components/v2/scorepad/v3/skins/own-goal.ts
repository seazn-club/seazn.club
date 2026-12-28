// What an own goal does to a goal's entry, for every sport that has one: football, field hockey and ice hockey.
//
// The scorer taps the team that GETS the goal, then says it was an own goal. The engine records it from the other end: `by`
// is the side whose player put it in, and `applyGoal` credits the opponent of `by`. So setting the flag alone gave the goal
// to the wrong team; `by` has to become the other side with it. The dock is built from the entry, so from then on it asks
// for a player of the team that put it in. One helper, because football's skin and the two hockeys' (period-shared.ts)
// share no other code.

const carries = (payload: Record<string, unknown>, flag: Readonly<Record<string, unknown>>): boolean => {
  const said = Object.entries(flag);
  return said.length > 0 && said.every(([key, value]) => payload[key] === value);
};

/** Which of the two a goal counts for: `by`, or `other` for an own goal. As the engine credits it (`applyGoal`, in football and in the period kernel). */
export function goalFor<T>(payload: Record<string, unknown>, flag: Readonly<Record<string, unknown>>, by: T, other: T): T {
  return carries(payload, flag) ? other : by;
}

/** A goal's entry once the scorer says it was an own goal. The engine credits the opponent of `by`, so `by` becomes the other side and
 *  the side tapped keeps the goal. `drop`: the fields that no longer hold, first of all the players of the side tapped.
 *  An entry that carries the flag already comes back as it is: a stored own goal opened again offers the answer again, and a
 *  second one must not turn `by` back.
 *  Throws when `by` is neither side. */
export function ownGoalPayload(
  payload: Record<string, unknown>,
  sides: { home: string; away: string },
  flag: Readonly<Record<string, unknown>>,
  drop: readonly string[],
): Record<string, unknown> {
  const { by } = payload;
  if (by !== sides.home && by !== sides.away) {
    throw new Error(`ownGoalPayload: "by" is ${JSON.stringify(by)}, which is neither side of this match`);
  }
  if (carries(payload, flag)) return payload;
  const kept = Object.fromEntries(Object.entries(payload).filter(([key]) => !drop.includes(key)));
  return { ...kept, ...flag, by: by === sides.home ? sides.away : sides.home };
}
