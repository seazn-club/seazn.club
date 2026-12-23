// A text limit counted in UTF-16 units, as `"…".length` and an input's `maxlength` count it.
//
// Since 4.6 zod's own `.max()` counts code points, so an emoji is one where `.length` says two. Most of our limits only
// keep a text reasonable and take zod's count. Use this one where the units are the rule: a contract states them, or the
// code after the schema (or the browser before it) counts `.length`.
//
// Pure zod, relative-import-safe: scripts/openapi-gen.ts loads this bare.
import type { z } from "zod";

/** `schema.max(max)`, refusing a text longer than `max` UTF-16 units. The issue and the published `maxLength` are zod's own. */
export function utf16Max(schema: z.ZodString, max: number): z.ZodString {
  return schema.max(max).check((payload) => {
    // Over in units but not in code points: zod's `.max` let it through, so it has no issue yet.
    if (payload.value.length > max && payload.issues.length === 0) {
      payload.issues.push({ code: "too_big", origin: "string", maximum: max, inclusive: true, input: payload.value, continue: true });
    }
  });
}
