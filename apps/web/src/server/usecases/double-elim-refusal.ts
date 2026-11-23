import "server-only";
// W6 double elimination, app PR A, Task 11: the one way the server raises a double-elimination refusal. The status, the code and the English
// sentence come from the client-safe table (`lib/double-elim-refusals.ts`), so a throw site names only the code; `details` rides on the error
// body as machine-readable hints, the way HttpError's `extra` does everywhere else (`api-v1/http.ts` merges it into the envelope).
//
// No placeholder fill: the table's sentences name nothing today (a test pins that), so the English is sent verbatim. `knockoutRefusal` and
// `roundRobinRefusal` each carry the same eight-line `{name}` fill; a third copy is not built for a row that does not exist. The day a row of this
// table needs a placeholder, that fill is the third copy and is extracted into one helper then (the design note of Task 11).
import { HttpError } from "@/lib/errors";
import { DOUBLE_ELIM_REFUSALS, type DoubleElimRefusalCode } from "@/lib/double-elim-refusals";

export function doubleElimRefusal(code: DoubleElimRefusalCode, details?: Record<string, unknown>): HttpError {
  const { status, en } = DOUBLE_ELIM_REFUSALS[code];
  return new HttpError(status, en, code, details);
}
