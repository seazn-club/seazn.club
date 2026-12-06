// W7a app PR B Task 7 (RB7-E3, E8): an americano's or mexicano's setup refused by name - no court, or no round. Import-free, so the stage
// schema (`server/api-v1/schemas/stages.ts`, loaded bare by the OpenAPI generator under strip-types) refuses with these sentences, `http.ts`
// reads the sentence back as the code, and the engine's own refusal of the same input at a draw (`lib/americano-engine-refusal.ts`) says
// the same thing under the same code. The organiser reads it in their language off the code (`lib/americano-error.ts`).

export const AMERICANO_NEEDS_COURT = "AMERICANO_NEEDS_COURT";
export const AMERICANO_ROUNDS_INVALID = "AMERICANO_ROUNDS_INVALID";

/** The server's English for each (the envelope carries no locale). */
export const AMERICANO_NEEDS_COURT_EN = "Choose at least one court.";
export const AMERICANO_ROUNDS_INVALID_EN = "Choose at least one round.";
