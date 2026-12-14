// The kit's two link-bearing islands, rendered for real (react-dom/server) with the shared state stubbed, so what the DOM-less vitest
// environment can see of "a pasted link fills every post" and "the mail link carries it" runs on every CI, not only in the e2e spec
// (e2e/mobile/public-pages.spec.ts, which needs a build with the Revshare switch on and so is skipped by the default e2e run). What a
// click does (Copy, the clipboard, the paste) stays the e2e spec's: no DOM here.
//
// The expected texts are written out in THIS file from its own fixtures (a template per audience with the token in it), never read back
// from the helpers under test.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIENCES, type Audience } from "@/lib/affiliate-kit-audience";

const kit = vi.hoisted(() => ({
  value: { link: "", audience: "club", setAudience: () => {}, saveLink: () => null } as {
    link: string;
    audience: string;
    setAudience: (a: string) => void;
    saveLink: (raw: string) => string | null;
  },
}));
vi.mock("../kit-context", () => ({ useKit: () => kit.value }));

import { AudiencePitch, type PitchCopy } from "../audience-picker";
import { LinkBox, type LinkBoxLabels } from "../link-box";
import { PostsSection, type PostsCopy, type PostsLabels } from "../posts-section";

const TOKEN = "[YOUR LINK]";
// An ampersand and a query: the characters that HTML and a mailto address each have to escape.
const LINK = "https://partner.example/r/abc123?a=1&b=2";

/** One recognisable post set per audience, the token in each, one [BLANK] left for the affiliate. */
const copy = (aud: string): PostsCopy => ({
  title: `${aud.toUpperCase()} TITLE`,
  social: `${aud} social post ${TOKEN} [CLUB NAME]`,
  email: { subject: `${aud} subject line`, text: `${aud} email line one\n\nread more at ${TOKEN}` },
  blog: `${aud} blog paragraph, see ${TOKEN}`,
});
const audiences = Object.fromEntries(AUDIENCES.map((a) => [a, copy(a)])) as Record<Audience, PostsCopy>;

const postsLabels: PostsLabels = {
  heading: "H",
  writtenFor: "for",
  change: "change",
  linkSet: "set {link}",
  linkEmpty: "empty {token}",
  setLink: "set your link",
  blanks: "blanks",
  titles: { social: "Social", email: "Email", blog: "Blog" },
  copyButtons: { social: "Copy post", email: "Copy email", blog: "Copy paragraph" },
  subject: "Subject",
  mailto: "Open in mail",
  mailtoNeedsLink: "needs a link",
  copied: "Copied",
  liveCopied: "Copied to the clipboard",
  hintWithLink: "with link",
  hintNoLink: "no link {token}",
  hintFill: "fill {blanks}",
  hintFailed: "failed",
};
const boxLabels: LinkBoxLabels = {
  label: "Your link",
  placeholder: "paste",
  save: "Save",
  statusEmpty: "none yet {token}",
  statusSet: "saved {link}",
  statusBad: "not a web link",
  local: "Saved in this browser only.",
  test: "Test your link",
  self: "Buying through your own link does not count.",
  clear: "Clear",
  get: "Get your link",
};

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&#39;": "'" };
const decode = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (e) => ENTITIES[e]!);
/** The opening tag of the element with this data-testid, as written in the markup. */
function openTag(html: string, id: string): string {
  const m = html.match(new RegExp(`<[a-z0-9]+\\b[^>]*data-testid="${id}"[^>]*>`));
  expect(m, `data-testid="${id}" not in the markup`).not.toBeNull();
  return m![0];
}
const attr = (tag: string, name: string): string | null => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decode(m[1]!) : null;
};
const hasClass = (tag: string, cls: string) => (attr(tag, "class") ?? "").split(/\s+/).includes(cls);
/** The decoded text of the element with this data-testid (no nested elements in the ones asked for). */
function textOf(html: string, id: string): string {
  const m = html.match(new RegExp(`<([a-z0-9]+)\\b[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`));
  expect(m, `data-testid="${id}" not in the markup`).not.toBeNull();
  return decode(m![2]!.replace(/<[^>]+>/g, ""));
}

const posts = () => renderToStaticMarkup(<PostsSection audiences={audiences} labels={postsLabels} token={TOKEN} lang="en" />);
const box = () => renderToStaticMarkup(<LinkBox labels={boxLabels} token={TOKEN} portalUrl="https://portal.example/join" />);
const withState = (link: string, audience: Audience) => {
  kit.value = { ...kit.value, link, audience };
};
beforeEach(() => {
  kit.value = { link: "", audience: "club", setAudience: () => {}, saveLink: () => null };
});

describe("posts: a saved link fills every post of the chosen audience", () => {
  it("each audience, each post: the link replaces the token, the audience's own words show, no other audience's do (anti-vacuity: counts)", () => {
    let checked = 0;
    for (const aud of AUDIENCES) {
      withState(LINK, aud);
      const html = posts();
      const others = AUDIENCES.filter((a) => a !== aud);
      const expected = {
        social: `${aud} social post ${LINK} [CLUB NAME]`,
        email: `${aud} email line one\n\nread more at ${LINK}`,
        blog: `${aud} blog paragraph, see ${LINK}`,
      };
      for (const kind of ["social", "email", "blog"] as const) {
        const text = textOf(html, `kit-post-text-${kind}`);
        expect(text, `${aud} ${kind}`).toBe(expected[kind]);
        expect(text, `${aud} ${kind} keeps no token once a link is saved`).not.toContain(TOKEN);
        for (const other of others) expect(text, `${aud} ${kind} shows ${other}'s words`).not.toContain(`${other} `);
        checked++;
      }
      expect(textOf(html, "kit-posts-audience")).toBe(`${aud.toUpperCase()} TITLE`);
    }
    expect(checked).toBe(AUDIENCES.length * 3);
  });

  it("with no link the token stays in the post, the link line asks for one, and the mail link is disabled and out of the tab order", () => {
    withState("", "league");
    const html = posts();
    for (const kind of ["social", "email", "blog"]) expect(textOf(html, `kit-post-text-${kind}`), kind).toContain(TOKEN);
    expect(textOf(html, "kit-posts-linkstate")).toContain("empty [YOUR LINK]");
    expect(html).toMatch(/data-testid="kit-posts-set-link"/);
    const mail = openTag(html, "kit-mailto");
    expect(attr(mail, "href")).toBe("#posts");
    expect(attr(mail, "aria-disabled")).toBe("true");
    expect(attr(mail, "tabindex")).toBe("-1");
    expect(textOf(html, "kit-hint-email")).toBe("needs a link");
  });

  it("with a link the mail link opens the mail app with the audience's subject and the filled email, both encoded", () => {
    withState(LINK, "tournament");
    const mail = openTag(posts(), "kit-mailto");
    const subject = "tournament subject line";
    const body = `tournament email line one\n\nread more at ${LINK}`;
    expect(attr(mail, "href")).toBe(`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
    expect(attr(mail, "aria-disabled")).toBe("false");
    expect(attr(mail, "tabindex")).toBeNull();
    // the link survives the round trip through the address
    const href = attr(mail, "href")!;
    expect(decodeURIComponent(href.split("&body=")[1]!)).toContain(LINK);
  });

  it("switching the audience changes the mail link with it (a second state, not just the first)", () => {
    withState(LINK, "club");
    const first = attr(openTag(posts(), "kit-mailto"), "href");
    withState(LINK, "chess");
    const second = attr(openTag(posts(), "kit-mailto"), "href");
    expect(first).toContain(encodeURIComponent("club subject line"));
    expect(second).toContain(encodeURIComponent("chess subject line"));
    expect(second).not.toBe(first);
  });
});

describe("the pasted link is blocked from analytics capture and replay (ph-no-capture) wherever it is printed or linked", () => {
  it("the posts: the link line, each post and the mail anchor, linked or not", () => {
    let checked = 0;
    for (const link of ["", LINK]) {
      withState(link, "club");
      const html = posts();
      for (const id of ["kit-posts-linkstate", "kit-post-social", "kit-post-email", "kit-post-blog", "kit-mailto"]) {
        expect(hasClass(openTag(html, id), "ph-no-capture"), `${id} (link ${link ? "set" : "empty"})`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(10);
  });

  it("the link box: the form always, and the Test your link anchor once a link is saved", () => {
    withState("", "club");
    expect(hasClass(openTag(box(), "kit-link-form"), "ph-no-capture")).toBe(true);
    withState(LINK, "club");
    const html = box();
    expect(hasClass(openTag(html, "kit-link-form"), "ph-no-capture")).toBe(true);
    const test = openTag(html, "kit-link-test");
    expect(hasClass(test, "ph-no-capture")).toBe(true);
    expect(attr(test, "href")).toBe(LINK);
  });
});

describe("the link box", () => {
  it("shows the saved link in the field and in the status line, with a test link and the self-referral note", () => {
    withState(LINK, "club");
    const html = box();
    expect(attr(openTag(html, "kit-link-input"), "value")).toBe(LINK);
    expect(textOf(html, "kit-link-status")).toBe(`saved ${LINK}`);
    expect(textOf(html, "kit-link-self")).toBe(boxLabels.self);
    expect(html).toMatch(/data-testid="kit-link-clear"/);
    expect(html).not.toMatch(/data-testid="kit-link-get"/);
    expect(attr(openTag(html, "kit-link-test"), "rel")).toBe("noopener noreferrer");
  });

  it("with no link the field is empty, the status explains the token, and the way to GET a link replaces the test link and its note", () => {
    withState("", "club");
    const html = box();
    expect(attr(openTag(html, "kit-link-input"), "value")).toBe("");
    expect(textOf(html, "kit-link-status")).toBe(`none yet ${TOKEN}`);
    expect(attr(openTag(html, "kit-link-get"), "href")).toBe("https://portal.example/join");
    for (const id of ["kit-link-test", "kit-link-self", "kit-link-clear"]) expect(html, id).not.toMatch(new RegExp(`data-testid="${id}"`));
  });
});

// The pitch's picture: a phone screen declares its shape for the stylesheet (`--ak-w`, `--ak-h`: see kit-static.test.tsx), a landscape one
// does not. The sizes are ones no real asset has, so a helper that typed the real phone screen's 780 x 1386 would not pass.
describe("AudiencePitch's picture", () => {
  const pitchFor = (phone: boolean, width: number, height: number): PitchCopy => ({
    title: "T",
    who: "W",
    points: ["p1", "p2", "p3"],
    shot: { src: "/s.webp", width, height, phone, alt: "ALT", caption: "CAP" },
  });
  const imgTag = (html: string): string => {
    const m = html.match(/<img\b[^>]*>/);
    expect(m, "the pitch has a picture").not.toBeNull();
    return m![0]!;
  };
  const render = (phone: boolean, width: number, height: number) => {
    kit.value = { ...kit.value, audience: "club" };
    const pitches = Object.fromEntries(AUDIENCES.map((a) => [a, pitchFor(phone, width, height)])) as Record<Audience, PitchCopy>;
    return renderToStaticMarkup(<AudiencePitch pitches={pitches} />);
  };
  it("a phone screen carries the shape it declares, its own and no other", () => {
    const html = render(true, 300, 500);
    expect(imgTag(html)).toContain('style="--ak-w:300;--ak-h:500"');
    expect(imgTag(html)).toContain('width="300" height="500"');
    expect(html).toContain('class="ak-pitch-shot is-phone"');
    expect(imgTag(render(true, 640, 480))).toContain('style="--ak-w:640;--ak-h:480"');
  });
  it("a landscape screen carries none (negative pair)", () => {
    const html = render(false, 1400, 811);
    expect(imgTag(html)).not.toContain("style=");
    expect(html).not.toContain("is-phone");
  });
});
