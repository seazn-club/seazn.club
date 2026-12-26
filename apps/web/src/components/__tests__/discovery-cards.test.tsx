import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DiscoveryCard } from "../discovery-cards";
import type { DiscoveryEntry } from "@/server/public-site/discovery";

const dict = {
  "discovery.badge.live": "LIVE-XX",
  "discovery.badge.featured": "FEATURED-XX",
  "discovery.by": "PAR {org}",
};

const entry = (over: Partial<DiscoveryEntry> = {}): DiscoveryEntry => ({
  id: "e1",
  name: "Harbor Cup",
  slug: "harbor-cup",
  starts_on: "2026-08-01",
  ends_on: "2026-08-03",
  status: "published",
  city: "Leeds",
  country: "UK",
  tagline: null,
  hero_image_path: null,
  featured: true,
  org_name: "Riverside",
  org_slug: "riverside",
  sports: ["cricket"],
  entrant_count: 12,
  in_play_count: 2,
  next_fixture_at: null,
  ...over,
});

describe("DiscoveryCard i18n", () => {
  it("reads its badges and byline from the dict", () => {
    const html = renderToStaticMarkup(
      <DiscoveryCard entry={entry()} dict={dict} lang="fr" />,
    );
    expect(html).toContain("LIVE-XX");
    expect(html).toContain("FEATURED-XX");
    // "by {org}" interpolation, and no leftover hardcoded English chrome.
    expect(html).toContain("PAR Riverside");
    expect(html).not.toContain(">by ");
  });

  it("badges only render when the entry warrants them", () => {
    const html = renderToStaticMarkup(
      <DiscoveryCard entry={entry({ featured: false, in_play_count: 0 })} dict={dict} lang="fr" />,
    );
    expect(html).not.toContain("LIVE-XX");
    expect(html).not.toContain("FEATURED-XX");
  });
});

describe("DiscoveryCard JSON-LD", () => {
  it("omits JSON-LD unless withJsonLd is set", () => {
    const html = renderToStaticMarkup(<DiscoveryCard entry={entry()} dict={dict} lang="en" />);
    expect(html).not.toContain("application/ld+json");
  });

  it("emits escaped SportsEvent JSON-LD with eventStatus, organizer url, location and tagline description", () => {
    const html = renderToStaticMarkup(
      <DiscoveryCard
        entry={entry({ name: "Cup </script><script>alert(1)</script>", tagline: "Fast *indoor* play" })}
        dict={dict}
        lang="en"
        withJsonLd
      />,
    );
    const match = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
    expect(match).not.toBeNull();
    expect(match![1]).not.toContain("</script>");
    const parsed = JSON.parse(match![1]!);
    expect(parsed).toMatchObject({
      "@context": "https://schema.org",
      "@type": "SportsEvent",
      name: "Cup </script><script>alert(1)</script>",
      description: "Fast indoor play",
      startDate: "2026-08-01",
      endDate: "2026-08-03",
      location: { "@type": "Place", name: "Leeds, UK" },
      eventStatus: "https://schema.org/EventScheduled",
      organizer: { "@type": "SportsOrganization", name: "Riverside" },
    });
    expect(parsed.organizer.url).toMatch(/\/live\/riverside$/);
    expect(parsed.url).toMatch(/\/live\/riverside\/harbor-cup$/);
  });

  it("marks completed/archived entries as EventCompleted", () => {
    const html = renderToStaticMarkup(
      <DiscoveryCard entry={entry({ status: "completed" })} dict={dict} lang="en" withJsonLd />,
    );
    const match = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
    expect(JSON.parse(match![1]!).eventStatus).toBe("https://schema.org/EventCompleted");
  });
});
