// What a player with no match is offered on /me (spec 2026-12-22 player home, Part 1, the new player): only what is open to this
// account and not done yet, in one order. The page's own wiring is me-page-tabs.test.tsx's.
//
// Sport: none of this reads one.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { ORG_ROLES, type OrgRole } from "@/lib/types";
import { NextSteps, nextSteps } from "../next-steps";

type At = Parameters<typeof nextSteps>[0];
const club = (id: string, role: OrgRole) => ({ id, slug: `slug-${id}`, name: `Club ${id}`, role });
const NOTHING: At = { orgs: [], activeOrgId: null, persons: [], lichess: { configured: false, linkedUsername: null }, locale: "en" };
const steps = (over: Partial<At>) => nextSteps({ ...NOTHING, ...over }).map((s) => [s.title, s.href]);
const QUICK = ["me.steps.quickMatch", "/en/play"];

describe("nextSteps", () => {
  it("an account with nothing: a quick match, in the page's language", () => {
    expect(steps({})).toEqual([QUICK]);
    expect(steps({ locale: "fr" })).toEqual([["me.steps.quickMatch", "/fr/play"]]);
  });

  it("the events they run come first, for an owner or an admin of a club and not for its viewer", () => {
    const runs = ORG_ROLES.filter((role) => steps({ orgs: [club("a", role)] })[0]![0] === "me.steps.events");
    expect(runs).toEqual(["owner", "admin"]);
    expect(steps({ orgs: [club("a", "owner")] })).toEqual([["me.steps.events", "/o/slug-a"], QUICK]);
  });

  it("of several clubs, the one they were last in where they run it, else the first they do", () => {
    const orgs = [club("a", "viewer"), club("b", "owner"), club("c", "admin")];
    for (const [activeOrgId, slug] of [["c", "slug-c"], ["a", "slug-b"], [null, "slug-b"]] as const) {
      expect(steps({ orgs, activeOrgId })[0], String(activeOrgId)).toEqual(["me.steps.events", `/o/${slug}`]);
    }
  });

  it("a photo is asked for once somebody can add one and has none; Lichess where it can be linked and is not", () => {
    const record = { hasPhotoFeature: true, photo: null, consent_locked: false };
    const photo = ["me.steps.photo", "/me?tab=settings"];
    expect(steps({ persons: [record] })).toEqual([QUICK, photo]);
    // On no roster; one an organiser manages; and one who has a photo in another club.
    expect(steps({ persons: [{ ...record, hasPhotoFeature: false }] })).toEqual([QUICK]);
    expect(steps({ persons: [{ ...record, consent_locked: true }] })).toEqual([QUICK]);
    expect(steps({ persons: [record, { ...record, photo: "https://img.test/a.png" }] })).toEqual([QUICK]);
    expect(steps({ lichess: { configured: true, linkedUsername: null } })).toEqual([QUICK, ["me.steps.lichess", "/me?tab=settings"]]);
    expect(steps({ lichess: { configured: true, linkedUsername: "pat" } })).toEqual([QUICK]);
  });
});

it("NextSteps: each is one link with its words, in each language, and the club's name where it is about one", () => {
  const all = nextSteps({
    ...NOTHING, orgs: [club("a", "owner")], persons: [{ hasPhotoFeature: true, photo: null, consent_locked: false }],
    lichess: { configured: true, linkedUsername: null },
  });
  expect(all).toHaveLength(4);
  const seen = new Set<string>();
  for (const [locale, dict] of Object.entries({ en, es, fr, nl })) {
    const html = renderToStaticMarkup(<NextSteps steps={all} ui={dict as unknown as Dict} />);
    const links = [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [m[1], m[2]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()]);
    const say = (key: string) => (dict as Record<string, string>)[key];
    expect(links, locale).toEqual(all.map((s) => [s.href, s.detail ? `${say(s.title)} ${s.detail}` : say(s.title)]));
    seen.add(links.map((l) => l[1]).join());
  }
  expect(seen.size, "four languages").toBe(4);
});
