// The pilot landing pages' parts, rendered to static markup (this suite has no DOM). Playback, taps and layout are the browser check's
// job (e2e/marketing-pilot.spec.ts).
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PilotClips } from "../pilot-clips";
import { PilotDeal } from "../pilot-parts";
import { PilotSignupLink } from "../pilot-signup-link";

const render = (el: ReactElement) => renderToStaticMarkup(el);
const clip = (id: string) => ({ id, video: `/${id}.mp4`, poster: `/${id}.webp`, width: 1560, height: 1080, frame: "web" as const, title: `T ${id}`, blurb: "b", caption: "c", alt: "a" });

describe("pilot page parts", () => {
  it("the player lists every clip and stages the first as its poster, with no autoplay attribute", () => {
    const html = render(<PilotClips clips={[clip("one"), clip("two"), clip("three")]} labels={{ play: "Play", pause: "Pause", list: "Clips" }} />);
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(3);
    expect(html).toContain('src="/one.webp"');
    expect(html).not.toMatch(/autoplay/i);
  });

  it("the sign-up link carries the sport in its campaign", () => {
    const html = render(<PilotSignupLink sport="badminton" placement="hero" className="x">Sign up free</PilotSignupLink>);
    expect(html).toContain('href="/login?tab=signup&amp;utm_source=pilot&amp;utm_medium=landing&amp;utm_campaign=pilot-badminton"');
  });

  it("the deal shows both sides", () => {
    const html = render(<PilotDeal get={{ title: "You get", items: [{ line: "Pro free for 6 months", note: "n" }] }} ask={{ title: "We ask", items: [{ line: "A short story", note: "n" }] }} />);
    expect(html).toContain("You get");
    expect(html).toContain("We ask");
    expect(html).toContain("Pro free for 6 months");
  });
});
