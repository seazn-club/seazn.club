// An arm of a `z.union` whose refusals a client reads.
//
// When a body fits no arm, the union answers with one arm's issues if every other arm is ruled out, and with a bare
// "Invalid input" otherwise. zod 4.6 changed what rules an arm out, twice, and each change lost a refusal we send by name:
//
// - An unknown key no longer does. `{ requestedByes }` on PATCH /stages/{id} was answered by the americano arm's
//   "unrecognized key", not by the Swiss arm's own refusal (http.ts `swissRequestedByesOf`).
// - A list over its `.max()` now does. 21 stages were "Invalid input", not "expected array to have <=20 items".
//
// Pure zod, relative-import-safe: scripts/openapi-gen.ts loads this bare.
import type { z } from "zod";

/** The arm's issues, each marked (`continue`) as zod 4.4 marked it: true keeps the arm in the running, anything else rules it out. */
function remark(payload: z.core.ParsePayload): z.core.ParsePayload {
  payload.issues = payload.issues.map((issue) => {
    if (issue.code === "unrecognized_keys") return { ...issue, continue: false };
    if (issue.code === "too_big" && issue.origin === "array") return { ...issue, continue: true };
    return issue;
  });
  return payload;
}

/** `arm`, ruled out of its union as zod 4.4 did it. What the arm accepts, and its published schema, are unchanged.
 *
 *  The marks change when the arm has finished, so the size guard of zod 4.6.6 (memory exhaustion) is whole: a list over its limit is
 *  refused before an element is read, and none of the arm's refinements sees the raw list. Two things follow. The answer names the
 *  limit and nothing about the elements. And a union of these arms must have no refinement of its own.
 *
 *  It wraps the copy's `run`, because a `.check()` is skipped after the size guard. `parse` is no place for it: zod's memoizer puts
 *  its own `parse` back on the first call. */
export function unionArm<T extends z.ZodType>(arm: T): T {
  const own = arm.clone();
  const run = own._zod.run;
  own._zod.run = (payload, ctx) => {
    const done = run(payload, ctx);
    return done instanceof Promise ? done.then(remark) : remark(done);
  };
  return own;
}
