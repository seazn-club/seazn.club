// The Directory's court write and its refusal wording, in one place so the court picker (schedule settings, the
// Auto-schedule window, the division builder) and the Directory's own Venues tab cannot disagree about either.
// Client-safe and small on purpose: the picker must not pull venues-panel.tsx's module graph into the board bundle.
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import type { useMsg } from "@/components/i18n/dict-provider";

type Msg = ReturnType<typeof useMsg>;

/** The court a create answers with: the columns the board and the picker read (no calendar, which a new court has not got). */
export interface CreatedCourt {
  id: string;
  venue_id: string;
  name: string;
  sort: number;
  tags: string[];
  archived_at: string | null;
  created_at: string;
}

/** Add a court to a venue: `POST /api/v1/orgs/{orgId}/venues/{venueId}/courts`, the one request the Directory sends. */
export function createCourt(orgId: string, venueId: string, name: string): Promise<CreatedCourt> {
  return apiV1<CreatedCourt>(`/api/v1/orgs/${orgId}/venues/${venueId}/courts`, { method: "POST", json: { name } });
}

/** What a refused venue or court write says, in the Directory's own words. A refusal with no wording of its own
 *  (a missing right, a venue deleted meanwhile) says what the server said. */
export function venueActionError(err: unknown, msg: Msg): string {
  if (err instanceof ApiV1Error) {
    switch (err.code) {
      case "VENUE_NOT_EMPTY":
        return msg("venues.error.VENUE_NOT_EMPTY");
      case "VENUE_IN_USE":
        return msg("venues.error.VENUE_IN_USE");
      case "COURT_IN_USE":
        return msg("venues.error.COURT_IN_USE");
      case "COURT_NAME_TAKEN":
        return msg("venues.error.COURT_NAME_TAKEN");
      case "COURT_HOURS_OVERLAP":
        return msg("venues.error.COURT_HOURS_OVERLAP");
      case "COURT_EXCEPTION_DUPLICATE_DATE":
        return msg("venues.error.COURT_EXCEPTION_DUPLICATE_DATE");
      default:
        return err.message || msg("venues.error.generic");
    }
  }
  return err instanceof Error ? err.message : msg("venues.error.generic");
}
