// The copy-ready posts' helpers: link checking, filling, blanks, the email's clipboard text and mailto. Pure; apps/web vitest has no DOM.
import { describe, expect, it } from "vitest";
import {
  LINK_MAX_LENGTH,
  blanksIn,
  emailClipboardText,
  fillLink,
  mailtoHref,
  normaliseLink,
} from "@/lib/affiliate-kit-posts";

describe("normaliseLink", () => {
  it("accepts an empty value (it clears the link)", () => {
    expect(normaliseLink("")).toEqual({ ok: true, value: "" });
    expect(normaliseLink("   ")).toEqual({ ok: true, value: "" });
  });
  it("accepts an https link and returns the address as the URL parser writes it", () => {
    expect(normaliseLink("https://partner.example/r/abc")).toEqual({ ok: true, value: "https://partner.example/r/abc" });
    expect(normaliseLink("  https://partner.example  ")).toEqual({ ok: true, value: "https://partner.example/" });
  });
  it("adds https:// to a bare domain and path", () => {
    expect(normaliseLink("partner.example/r/abc")).toEqual({ ok: true, value: "https://partner.example/r/abc" });
  });
  it("accepts http (some partner portals still hand out one)", () => {
    expect(normaliseLink("http://partner.example/x")).toEqual({ ok: true, value: "http://partner.example/x" });
  });
  it("refuses every non-web scheme, which would otherwise land in a post and an href", () => {
    let refused = 0;
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "mailto:someone@example.com",
      "ftp://partner.example/x",
      "file:///etc/passwd",
      "vbscript:msgbox(1)",
    ]) {
      expect(normaliseLink(bad), bad).toEqual({ ok: false });
      refused++;
    }
    expect(refused).toBe(7);
  });
  it("refuses a value with whitespace inside, a host with no dot, and a value that is not a link", () => {
    expect(normaliseLink("https://partner.example/a b")).toEqual({ ok: false });
    expect(normaliseLink("https://localhost/x")).toEqual({ ok: false });
    expect(normaliseLink("not a link")).toEqual({ ok: false });
    expect(normaliseLink("hello")).toEqual({ ok: false });
  });
  it("refuses a link longer than the cap, and accepts one exactly at it", () => {
    const prefix = "https://partner.example/";
    const atCap = prefix + "a".repeat(LINK_MAX_LENGTH - prefix.length);
    expect(atCap).toHaveLength(LINK_MAX_LENGTH);
    expect(normaliseLink(atCap).ok).toBe(true);
    expect(normaliseLink(atCap + "a")).toEqual({ ok: false });
  });
});

describe("fillLink", () => {
  const TOKEN = "[YOUR LINK]";
  it("puts the link into every token", () => {
    expect(fillLink(`a ${TOKEN} b ${TOKEN}`, TOKEN, "https://x.example/")).toBe("a https://x.example/ b https://x.example/");
  });
  it("leaves the text alone while no link is set", () => {
    expect(fillLink(`a ${TOKEN}`, TOKEN, "")).toBe(`a ${TOKEN}`);
  });
  it("works for a localized token with accents (the token is a parameter, not a literal)", () => {
    expect(fillLink("voir [VOTRE LIEN]", "[VOTRE LIEN]", "https://x.example/")).toBe("voir https://x.example/");
  });
});

describe("blanksIn", () => {
  const TOKEN = "[YOUR LINK]";
  it("lists each blank once, in order, and never the link token", () => {
    expect(blanksIn(`Hi [NAME], thought of [CLUB NAME]. Again [NAME]. ${TOKEN}`, TOKEN)).toEqual(["[NAME]", "[CLUB NAME]"]);
  });
  it("is empty for a post with nothing left to fill", () => {
    expect(blanksIn(`Have a look: ${TOKEN}`, TOKEN)).toEqual([]);
  });
  it("keeps accented capitals inside a blank (es/fr/nl)", () => {
    expect(blanksIn("Bonjour [PRÉNOM], pour [NOM DU CLUB OU DU CONGRÈS].", "[VOTRE LIEN]")).toEqual(["[PRÉNOM]", "[NOM DU CLUB OU DU CONGRÈS]"]);
  });
  it("reads the template, so a link with brackets in it is never a blank", () => {
    const template = `Look: ${TOKEN}`;
    expect(blanksIn(template, TOKEN)).toEqual([]);
    // the FILLED text would have shown one; the template does not
    expect(blanksIn(fillLink(template, TOKEN, "https://x.example/?q=[ABC]"), TOKEN)).toEqual(["[ABC]"]);
  });
});

describe("emailClipboardText / mailtoHref", () => {
  it("labels the subject on its own line, then the body", () => {
    expect(emailClipboardText("Subject", "Hello", "Body text")).toBe("Subject: Hello\n\nBody text");
  });
  it("encodes subject and body, so an ampersand or newline cannot end either early", () => {
    const href = mailtoHref("A & B", "line 1\nline 2 & more");
    expect(href).toBe("mailto:?subject=A%20%26%20B&body=line%201%0Aline%202%20%26%20more");
    const params = new URLSearchParams(href.slice("mailto:?".length));
    expect(params.get("subject")).toBe("A & B");
    expect(params.get("body")).toBe("line 1\nline 2 & more");
  });
});
