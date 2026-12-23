import type { MyOfficiatingAssignment, OfficiatingResponse } from "@/server/usecases/me-officiating";

/** One role on one match, as the server sends it. */
export function duty(
  fixture: string,
  scheduled_at: string | null,
  response: OfficiatingResponse,
  overrides: Partial<MyOfficiatingAssignment> = {},
): MyOfficiatingAssignment {
  const role_key = overrides.role_key ?? "referee";
  return {
    fixture_id: fixture,
    fixture_no: 1,
    fixture_official_id: `${fixture}:${role_key}`,
    official_id: "off1",
    org_name: "Riverside Cup",
    org_slug: "riverside",
    competition_name: "Summer",
    competition_slug: "summer",
    competition_visibility: "public",
    division_name: "U11",
    division_slug: "u11",
    sport_key: "football",
    home_name: "Home FC",
    away_name: "Away FC",
    home_slot_label: null,
    away_slot_label: null,
    org_default_locale: "en",
    scheduled_at,
    venue_tz: "UTC",
    venue_id: null,
    venue_name: null,
    court_id: null,
    court_name: null,
    fixture_status: "scheduled",
    role_key,
    response,
    decline_reason: null,
    responded_at: null,
    report_status: null,
    ...overrides,
  };
}
