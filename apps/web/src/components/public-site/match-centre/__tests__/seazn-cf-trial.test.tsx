// `?player=cf` trial (seazn-cf-trial.ts, seazn-cf-player.tsx): which pages take the Cloudflare player, and the address it is given.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SeaznCfPlayer } from "../seazn-cf-player";
import { cfIframeSrc, wantsCfPlayer } from "../seazn-cf-trial";
import { CF_FAILURE } from "../seazn-cf-sdk";
import { VideoClientReport } from "@/server/client-reports/video";
import { publicAccent, DEFAULT_PUBLIC_ACCENT } from "@/lib/public-theme";

const SRC = "https://customer-abc123.cloudflarestream.com/TOKEN.part.sig/manifest/video.m3u8?protocol=llhls";

describe("wantsCfPlayer", () => {
  it.each([
    ["?player=cf", true],
    ["player=cf", true],
    ["?tab=fixtures&player=cf", true],
    ["", false],
    ["?player=hls", false],
    ["?player=cff", false],
    ["?Player=cf", false],
    ["?tab=cf", false],
  ])("%j -> %s", (search, want) => expect(wantsCfPlayer(search)).toBe(want));
});

describe("wantsCfPlayer with the page's default", () => {
  it.each([
    ["", true, true],
    ["", false, false],
    ["?player=hls", true, false],
    ["?player=cf", false, true],
    ["?player=nope", true, true],
    ["?player=nope", false, false],
  ])("%j, default %s -> %s", (search, preferred, want) => expect(wantsCfPlayer(search, preferred)).toBe(want));
});

describe("cfIframeSrc", () => {
  it("puts the manifest's own host and token where Cloudflare takes a video id, and drops the manifest tail", () => {
    expect(cfIframeSrc(SRC)).toBe("https://customer-abc123.cloudflarestream.com/TOKEN.part.sig/iframe");
  });
  it("an accent (a plain hex) becomes the player's primaryColor, URL-encoded; anything else adds nothing", () => {
    expect(cfIframeSrc(SRC, "#7c3aed")).toBe("https://customer-abc123.cloudflarestream.com/TOKEN.part.sig/iframe?primaryColor=%237c3aed");
    for (const bad of ["", "red", "#zzz", "#7c3aed;x", "url(x)"]) expect(cfIframeSrc(SRC, bad), bad).toBe("https://customer-abc123.cloudflarestream.com/TOKEN.part.sig/iframe");
  });
  it("is null for an address that is not signed https", () => {
    for (const bad of ["", "/manifest/video.m3u8", "http://h/t/manifest", "https://host-only"]) expect(cfIframeSrc(bad), bad).toBeNull();
  });
});

describe("SeaznCfPlayer", () => {
  it("renders one iframe on the iframe address, titled, and no hls <video>", () => {
    const html = renderToStaticMarkup(<SeaznCfPlayer src={SRC} title="Live" />);
    expect(html).toContain('src="https://customer-abc123.cloudflarestream.com/TOKEN.part.sig/iframe"');
    expect(html).toContain('title="Live"');
    expect(html).toContain('data-testid="seazn-cf-player"');
    expect(html).not.toContain("<video");
  });
  it("a live shows the reconnecting line over the iframe; a recording's none", () => {
    const live = renderToStaticMarkup(<SeaznCfPlayer src={SRC} title="Live" follow reconnecting="Live stream reconnecting…" />);
    expect(live).toContain('data-testid="seazn-player-reconnecting"');
    expect(live).toContain("Live stream reconnecting…");
    expect(renderToStaticMarkup(<SeaznCfPlayer src={SRC} title="Live" follow />)).not.toContain("seazn-player-reconnecting");
  });
  it("renders nothing for an address it cannot read", () => {
    expect(renderToStaticMarkup(<SeaznCfPlayer src="nope" title="Live" />)).toBe("");
  });
});

describe("Cloudflare player failure reports", () => {
  it("the SDK failure is a report the server's own schema accepts (reason cf, player cf), codes only", () => {
    const body = { kind: "video", stage: "player", fixtureId: "20792bd8-940f-48a9-ab83-ec13dd2c67e7", source: "live", partNo: null, player: "cf", reason: CF_FAILURE.reason, hlsType: null, hlsDetails: null, httpStatus: null, mediaCode: null };
    expect(VideoClientReport.safeParse(body).success).toBe(true);
    expect(VideoClientReport.safeParse({ ...body, player: "vimeo" }).success, "premise: the enum is closed").toBe(false);
  });
});

describe("publicAccent", () => {
  it("a brand that resolves is its own hex; none, or one that fails the contrast guard, is the violet default", () => {
    expect(publicAccent({ colors: { primary: "#c2410c" } })).toBe("#c2410c");
    expect(publicAccent(null)).toBe(DEFAULT_PUBLIC_ACCENT);
    expect(publicAccent({ colors: { primary: "#ffff00" } }), "yellow on white fails 3:1").toBe(DEFAULT_PUBLIC_ACCENT);
  });

  it("follows the page's own chain: a competition without a colour takes the ORG's (the stg bug: violet beside an orange page), and the competition's own beats the org's", () => {
    const org = { colors: { primary: "#c2410c" } };
    const comp = { colors: { primary: "#0f766e" } };
    expect(publicAccent({}, org), "competition has no colour: the org's").toBe("#c2410c");
    expect(publicAccent(null, org)).toBe("#c2410c");
    expect(publicAccent(comp, org), "the competition's override wins").toBe("#0f766e");
    expect(publicAccent({}, {}), "neither: the default").toBe(DEFAULT_PUBLIC_ACCENT);
    expect(publicAccent({ colors: { primary: "#ffff00" } }, org), "a winner that fails the guard is the default, not the next blob").toBe(DEFAULT_PUBLIC_ACCENT);
  });
});
