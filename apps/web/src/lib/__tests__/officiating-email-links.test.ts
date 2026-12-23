// Where the mails that send somebody to the player home land. An official's two open the Officiating tab, because /me opens
// Matches for an official who also plays; a player's suspension mails open /me itself, where the suspension is above the tabs.
//
// Sport: none of these builders reads one.
import { describe, expect, it } from "vitest";
import {
  appOrigin,
  officialAssignedEmail,
  officialAssignmentChangedEmail,
  suspensionConfirmedEmail,
  suspensionServedEmail,
} from "../email";

const AT = "2026-08-01T09:00:00Z";
const official = { orgName: "Riverside", officialName: "Priya" };
const player = { orgName: "Riverside", divisionName: "Open", reason: "Two yellow cards" };

describe("the player home's address in mail", () => {
  it("each mail's button and its plain text go to the same place, in every language", async () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const mails = {
        assigned: [
          await officialAssignedEmail(
            { ...official, fixtures: [{ label: "A vs B", role_key: "referee", scheduled_at: AT, venue_tz: "UTC", venue: null, court_label: null }] },
            locale,
          ),
          "/me?tab=officiating",
        ],
        changed: [
          await officialAssignmentChangedEmail(
            { ...official, roleKey: "referee", label: "A vs B", prevAt: AT, nextAt: AT, venueTz: "UTC", court: null, venue: null },
            locale,
          ),
          "/me?tab=officiating",
        ],
        suspended: [await suspensionConfirmedEmail({ ...player, matchesTotal: 1, misses: [] }, locale), "/me"],
        served: [await suspensionServedEmail(player, locale), "/me"],
      } as const;
      for (const [name, [mail, path]] of Object.entries(mails)) {
        const to = `${appOrigin()}${path}`;
        const links = [...mail.html.matchAll(/href="([^"]*\/me[^"]*)"/g)].map((m) => m[1]);
        expect(links.length, `${name} ${locale}: it links there`).toBeGreaterThan(0);
        expect(new Set(links), `${name} ${locale}`).toEqual(new Set([to]));
        expect(mail.text.split(/\s+/), `${name} ${locale}: the text part`).toContain(to);
        checked++;
      }
    }
    expect(checked).toBe(16);
  });
});
