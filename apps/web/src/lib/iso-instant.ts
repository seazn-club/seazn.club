// An instant as our API reads one: an ISO 8601 date and time with a `Z`, or with `offset` any UTC offset. Seconds are
// OPTIONAL. zod 4.6 made `z.iso.datetime` refuse a time without seconds (RFC 3339 wants them), but our API has always
// taken `2026-12-23T10:00Z` and clients send it, so a datetime field is declared with this and not with zod's own.
// A field that does want seconds says so on top (BeatAt in server/api-v1/capture-schemas.ts).
//
// Only the pattern differs from zod's: the issue code, the default message and the published JSON Schema
// (`format: "date-time"`) are the same. Pure zod, relative-import-safe: api-v1/schemas/ is loaded bare by
// scripts/openapi-gen.ts, and tools/bench imports this too.
import { z } from "zod";

const DATE = z.regexes.date.source.slice(1, -1); // without its ^ and $
const TIME = "(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?";
const OFFSET = "([+-](?:[01]\\d|2[0-3]):[0-5]\\d)";
const UTC_ONLY = new RegExp(`^${DATE}T(?:${TIME}(?:Z))$`);
const ANY_OFFSET = new RegExp(`^${DATE}T(?:${TIME}(?:Z|${OFFSET}))$`);

export function isoInstant({ offset = false, error }: { offset?: boolean; error?: string } = {}): z.ZodISODateTime {
  return new z.ZodISODateTime({
    type: "string",
    format: "datetime",
    check: "string_format",
    offset,
    local: false,
    precision: null,
    pattern: offset ? ANY_OFFSET : UTC_ONLY,
    ...(error === undefined ? {} : { error: () => error }),
  });
}
