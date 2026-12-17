// The contact page's island (components/marketing/contact-form.tsx), driven the way a browser would
// through _hook-harness.tsx's renderIsland (vitest is `node` here, no jsdom): cards pressed, fields typed, the form submitted. The
// network seam is the api client (recorded; each test queues the answer); the Turnstile controller is a fake with the controller's
// own surface, so the REAL `withTurnstile` hands the REAL request its header. Copy is the REAL English dictionary, read from disk,
// and the brief's exact sentences are typed here (owner 2026-11-22), never read back from the island.
//
// Layout (cards beside the form from 768, stacked below) is the e2e's (e2e/mobile/public-pages.spec.ts): this file proves states.
// Sport: not applicable.
const apiMock = vi.hoisted(() => ({
  calls: [] as { url: string; method?: string; json?: unknown; headers?: Record<string, string> }[],
  queue: [] as ({ ok: true } | { ok: false; error: unknown } | { hold: Promise<unknown> })[],
}));
vi.mock("@/lib/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client")>();
  return {
    ...actual,
    api: (url: string, options?: { method?: string; json?: unknown; headers?: Record<string, string> }) => {
      apiMock.calls.push({ url, method: options?.method, json: options?.json, headers: options?.headers });
      const next = apiMock.queue.shift();
      if (!next) return Promise.resolve(null);
      if ("hold" in next) return next.hold;
      return next.ok ? Promise.resolve(null) : Promise.reject(next.error);
    },
  };
});
const turnstileFake = vi.hoisted(() => ({ token: null as string | null, resets: 0, actions: [] as string[] }));
vi.mock("@/components/turnstile-widget", () => {
  const controller = {
    token: () => Promise.resolve(turnstileFake.token),
    reset: () => {
      turnstileFake.resets++;
    },
  };
  return {
    useTurnstile: (action: string) => {
      turnstileFake.actions.push(action);
      return controller;
    },
    TurnstileWidget: function TurnstileWidgetStub() {
      return null;
    },
  };
});
vi.mock("@/components/i18n/dict-provider", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const { t } = await import("@/lib/i18n-runtime");
  const en = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../dictionaries/en/marketing.json"), "utf8")) as Record<string, string>;
  return { useT: () => (key: string, vars?: Record<string, string | number>) => t(en, key, vars) };
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { ApiError } from "@/lib/client";
import { TURNSTILE_ERROR_CODE, TURNSTILE_HEADER } from "@/lib/turnstile";
import { ContactForm, type ContactFormProps } from "../contact-form";

/** The brief's fixed copy (en, exact). */
const SUCCESS = (email: string) => `Thanks, we've got your message. We'll reply to ${email}.`;
const SEND_ERROR = "Couldn't send. Try again, or email support@seaznsports.com";
const HELPER = "Tell us how many organisations you run";
const BAD_EMAIL = "Enter a valid email, like name@club.com";
const NO_MESSAGE = "Enter a message";

const TOPICS = ["more-orgs", "billing", "help", "other"] as const;

function mount(props: Partial<ContactFormProps> = {}) {
  const island = renderIsland(ContactForm, { initialTopic: null, prefill: null, lang: "en", ...props } as ContactFormProps);
  const all = () => island.tree();
  const byTestId = (id: string) => all().find((e) => propsOf(e)["data-testid"] === id);
  const byId = (id: string) => all().find((e) => propsOf(e).id === id);
  const pressed = () => TOPICS.filter((k) => propsOf(byTestId(`contact-topic-${k}`)!)["aria-pressed"] === true);
  const press = (k: (typeof TOPICS)[number]) => (propsOf(byTestId(`contact-topic-${k}`)!).onClick as () => void)();
  const type = (id: string, value: string) => (propsOf(byId(id)!).onChange as (e: { target: { value: string } }) => void)({ target: { value } });
  const submit = () => (propsOf(byTestId("contact-form")!).onSubmit as (e: { preventDefault(): void }) => Promise<void>)({ preventDefault() {} });
  const text = () => textOf(all() as unknown as ReactElement);
  const fill = (over: Partial<Record<"name" | "email" | "org" | "message", string>> = {}) => {
    type("contact-name", over.name ?? "Maria Okafor");
    type("contact-email", over.email ?? "maria@harbourvale.club");
    if (over.org !== undefined) type("contact-org", over.org);
    type("contact-message", over.message ?? "We were charged twice.");
  };
  return { island, byTestId, byId, pressed, press, type, submit, text, fill };
}

/** `textOf` over the flat element list repeats nested text; read the top element's text instead, whitespace collapsed (as a
 *  browser's text match reads it). */
const pageText = (m: ReturnType<typeof mount>) => textOf(m.island.tree()[0]!).replace(/\s+/g, " ");

beforeEach(() => {
  apiMock.calls = [];
  apiMock.queue = [];
  turnstileFake.token = null;
  turnstileFake.resets = 0;
  turnstileFake.actions = [];
});

describe("the topic cards", () => {
  it("no topic: four cards, none pressed, and no form", () => {
    const m = mount();
    expect(m.pressed()).toEqual([]);
    expect(m.byTestId("contact-form")).toBeUndefined();
    let checked = 0;
    for (const k of TOPICS) {
      expect(m.byTestId(`contact-topic-${k}`), k).toBeDefined();
      checked++;
    }
    expect(checked).toBe(4);
    expect(turnstileFake.actions, "the bot check's own action").toContain("contact");
  });

  it("a preselected topic arrives pressed with the form open; pressing another card moves the selection (exactly one pressed)", () => {
    const m = mount({ initialTopic: "more-orgs" });
    expect(m.pressed()).toEqual(["more-orgs"]);
    expect(m.byTestId("contact-form")).toBeDefined();
    expect(pageText(m)).toContain("Message about More organisations");
    m.press("billing");
    expect(m.pressed()).toEqual(["billing"]);
    expect(pageText(m)).toContain("Message about Billing");
  });

  it("the more-orgs helper shows under the message for more-orgs only", () => {
    const m = mount({ initialTopic: "more-orgs" });
    expect(pageText(m)).toContain(HELPER);
    expect(propsOf(m.byId("contact-message")!)["aria-describedby"]).toBe("contact-message-helper");
    let checked = 0;
    for (const k of ["billing", "help", "other"] as const) {
      m.press(k);
      expect(pageText(m), k).not.toContain(HELPER);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("pressing a card from no topic opens the form", () => {
    const m = mount();
    m.press("help");
    expect(m.pressed()).toEqual(["help"]);
    expect(m.byTestId("contact-form")).toBeDefined();
  });
});

describe("the prefill", () => {
  it("signed in: name, email and organisation carry the session's values, with the signed-in line", () => {
    const m = mount({ initialTopic: "billing", prefill: { name: "Dana Payer", email: "dana@riverside.club", orgName: "Riverside SC" } });
    expect(propsOf(m.byId("contact-name")!).value).toBe("Dana Payer");
    expect(propsOf(m.byId("contact-email")!).value).toBe("dana@riverside.club");
    expect(propsOf(m.byId("contact-org")!).value).toBe("Riverside SC");
    expect(pageText(m)).toContain("Signed in. We filled in your details.");
  });

  it("signed out: every field empty and no signed-in line", () => {
    const m = mount({ initialTopic: "billing" });
    for (const id of ["contact-name", "contact-email", "contact-org", "contact-message"]) expect(propsOf(m.byId(id)!).value, id).toBe("");
    expect(pageText(m)).not.toContain("Signed in.");
  });
});

describe("sending", () => {
  it("success: one POST to /api/contact with the topic, the typed values and the page's locale; then the brief's sentence with the typed email", async () => {
    turnstileFake.token = "tok-contact-1";
    const m = mount({ initialTopic: "billing", lang: "fr" });
    m.fill({ email: "  maria@harbourvale.club " });
    apiMock.queue.push({ ok: true });
    await m.submit();
    expect(apiMock.calls).toHaveLength(1);
    const call = apiMock.calls[0]!;
    expect([call.url, call.method]).toEqual(["/api/contact", "POST"]);
    // No organisation typed: none sent (the strict schema drops "", so the body carries no key for it).
    expect(call.json).toEqual({ topic: "billing", name: "Maria Okafor", email: "maria@harbourvale.club", message: "We were charged twice.", locale: "fr" });
    expect(call.headers?.[TURNSTILE_HEADER], "the bot check's token rides the header").toBe("tok-contact-1");
    expect(m.byTestId("contact-form")).toBeUndefined();
    expect(pageText(m)).toContain(SUCCESS("maria@harbourvale.club"));
  });

  it("an organisation typed is sent", async () => {
    const m = mount({ initialTopic: "more-orgs" });
    m.fill({ org: "Harbour Vale SC" });
    await m.submit();
    expect((apiMock.calls[0]!.json as { orgName?: string }).orgName).toBe("Harbour Vale SC");
  });

  // Fix round 1 (ruling 4): the schema refuses a control character, and the form shows no error for the organisation, so a pasted
  // one there would make Send do nothing at all. The form takes them out first; the message keeps its line breaks and tab.
  it("pasted control characters are taken out before the send: none reaches the body, the message keeps its line breaks", async () => {
    const m = mount({ initialTopic: "billing" });
    m.fill({ name: "Maria\u0000 Okafor", email: "maria@harbourvale.club\u0007", org: "Harbour\u001b Vale", message: "Line one\u0000\nLine two\u0085\tend" });
    apiMock.queue.push({ ok: true });
    await m.submit();
    expect(apiMock.calls, "sent, not silently refused").toHaveLength(1);
    expect(apiMock.calls[0]!.json).toMatchObject({
      name: "Maria Okafor",
      email: "maria@harbourvale.club",
      orgName: "Harbour Vale",
      message: "Line one\nLine two\tend",
    });
    expect(m.byTestId("contact-success")).toBeDefined();
  });

  it("a control character in the organisation alone (a field with no error line) still sends, cleaned", async () => {
    const m = mount({ initialTopic: "more-orgs" });
    m.fill({ org: "Harbour Vale SC\u0000" });
    await m.submit();
    expect(apiMock.calls).toHaveLength(1);
    expect((apiMock.calls[0]!.json as { orgName?: string }).orgName).toBe("Harbour Vale SC");
  });

  it("an empty message sends nothing and shows its field error; a bad email the same; fixing both sends", async () => {
    const m = mount({ initialTopic: "help" });
    m.fill({ message: "   " });
    await m.submit();
    expect(apiMock.calls, "nothing sent").toHaveLength(0);
    expect(pageText(m)).toContain(NO_MESSAGE);
    expect(propsOf(m.byId("contact-message")!)["aria-invalid"]).toBe(true);

    m.fill({ email: "maria@harbourvale", message: "Real message" });
    await m.submit();
    expect(apiMock.calls).toHaveLength(0);
    expect(pageText(m)).toContain(BAD_EMAIL);
    expect(pageText(m)).not.toContain(NO_MESSAGE);

    m.fill();
    await m.submit();
    expect(apiMock.calls).toHaveLength(1);
    expect(pageText(m)).not.toContain(BAD_EMAIL);
  });

  it("sending disables the button and shows Sending…; a second press while in flight sends nothing", async () => {
    const m = mount({ initialTopic: "billing" });
    m.fill();
    let settle!: () => void;
    apiMock.queue.push({ hold: new Promise<void>((r) => (settle = () => r())) });
    const first = m.submit();
    await vi.waitFor(() => expect(apiMock.calls).toHaveLength(1));
    const button = m.byTestId("contact-send")!;
    expect(propsOf(button).disabled).toBe(true);
    expect(textOf(button)).toBe("Sending…");
    await m.submit();
    expect(apiMock.calls, "the second press sent nothing").toHaveLength(1);
    settle();
    await first;
    expect(pageText(m)).toContain(SUCCESS("maria@harbourvale.club"));
  });

  it("error: any refusal (429, the bot check's 403, a 500) shows the one sentence and keeps every typed value", async () => {
    const refusals = [
      new ApiError("Too many requests", 429),
      new ApiError("Verification failed", 403, TURNSTILE_ERROR_CODE),
      new ApiError("boom", 500),
    ];
    let checked = 0;
    for (const err of refusals) {
      const m = mount({ initialTopic: "billing" });
      m.fill({ org: "Harbour Vale SC" });
      apiMock.queue.push({ ok: false, error: err });
      await m.submit();
      expect(textOf(m.byTestId("contact-error")!), String(err.status)).toBe(SEND_ERROR);
      expect(propsOf(m.byId("contact-name")!).value).toBe("Maria Okafor");
      expect(propsOf(m.byId("contact-org")!).value).toBe("Harbour Vale SC");
      expect(propsOf(m.byId("contact-message")!).value).toBe("We were charged twice.");
      expect(propsOf(m.byTestId("contact-send")!).disabled, "the button is usable again").toBe(false);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("sequence: after a refusal, a second send that succeeds clears the error and shows the success", async () => {
    const m = mount({ initialTopic: "other" });
    m.fill();
    apiMock.queue.push({ ok: false, error: new ApiError("Too many requests", 429) });
    await m.submit();
    expect(m.byTestId("contact-error")).toBeDefined();
    apiMock.queue.push({ ok: true });
    await m.submit();
    expect(apiMock.calls).toHaveLength(2);
    expect(m.byTestId("contact-error")).toBeUndefined();
    expect(pageText(m)).toContain(SUCCESS("maria@harbourvale.club"));
  });

  it("after a sent message, pressing a card starts a new message: the form is back with the message cleared and the details kept", async () => {
    const m = mount({ initialTopic: "billing" });
    m.fill();
    await m.submit();
    expect(m.byTestId("contact-success")).toBeDefined();
    m.press("help");
    expect(m.byTestId("contact-success")).toBeUndefined();
    expect(propsOf(m.byId("contact-message")!).value).toBe("");
    expect(propsOf(m.byId("contact-email")!).value).toBe("maria@harbourvale.club");
  });

  it("after a refusal, pressing another card clears the refusal: it was about the last send", async () => {
    const m = mount({ initialTopic: "billing" });
    m.fill();
    apiMock.queue.push({ ok: false, error: new ApiError("Too many requests", 429) });
    await m.submit();
    expect(m.byTestId("contact-error"), "premise: the refusal shows").toBeDefined();
    m.press("help");
    expect(m.byTestId("contact-error")).toBeUndefined();
    expect(propsOf(m.byId("contact-message")!).value, "the typed message stays").toBe("We were charged twice.");
  });

  // Fix round 1 (ruling 3): the line is on the page before any topic is picked, and there is only ever ONE of it.
  it("no topic: 'Prefer email?' and the mailto sit under the cards, visible at every width; a topic moves the one line beside Send", () => {
    const m = mount();
    const mailtos = () => m.island.tree().filter((e) => propsOf(e)["data-testid"] === "contact-mailto");
    expect(m.byTestId("contact-form"), "premise: no form yet").toBeUndefined();
    expect(mailtos()).toHaveLength(1);
    expect(propsOf(mailtos()[0]!).href).toBe("mailto:support@seaznsports.com");
    expect(pageText(m)).toContain("Prefer email? support@seaznsports.com");
    const line = m.byTestId("contact-prefer-email")!;
    expect(String(propsOf(line).className), "not hidden on a phone").not.toMatch(/(^|\s)hidden(\s|$)/);
    m.press("billing");
    expect(mailtos(), "still one").toHaveLength(1);
    expect(textOf(m.byTestId("contact-form")!)).toContain("support@seaznsports.com");
  });

  it("the form carries 'Prefer email?' with href=\"mailto:support@seaznsports.com\", the one mailto that stays", () => {
    const m = mount({ initialTopic: "billing" });
    expect(pageText(m)).toContain("Prefer email?");
    const link = m.byTestId("contact-mailto")!;
    expect(propsOf(link).href).toBe("mailto:support@seaznsports.com");
    expect(textOf(link)).toBe("support@seaznsports.com");
  });
});

// Fix round 1 (ruling 2): on a phone the form is stacked BELOW the four cards, so a press changed nothing on screen. A press now brings
// the form into view and focuses its first field. The DOM is not here (vitest is `node`): the refs are handed fakes with the browser's
// surface, as stage-rail-popover.test.tsx does; e2e/mobile/public-pages.spec.ts proves it at 320 in a real browser.
describe("a card press brings the form into view (fix round 1)", () => {
  type Spies = { scrolls: unknown[]; focuses: unknown[] };
  function attach(m: ReturnType<typeof mount>, formTop: number): Spies {
    const spies: Spies = { scrolls: [], focuses: [] };
    (propsOf(m.byTestId("contact-form")!).ref as { current: unknown }).current = {
      getBoundingClientRect: () => ({ top: formTop }),
      scrollIntoView: (o: unknown) => void spies.scrolls.push(o),
    };
    (propsOf(m.byId("contact-name")!).ref as { current: unknown }).current = { focus: (o: unknown) => void spies.focuses.push(o) };
    return spies;
  }
  beforeEach(() => {
    vi.stubGlobal("window", { innerHeight: 568 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("phone (the form's top below the fold): the press scrolls the form's start into view and focuses the first field", () => {
    const m = mount({ initialTopic: "billing" });
    const spies = attach(m, 900);
    m.press("help");
    expect(spies.scrolls).toEqual([{ block: "start" }]);
    expect(spies.focuses).toEqual([{ preventScroll: true }]);
  });

  it("the form's top above the viewport (scrolled past it) scrolls back to it too", () => {
    const m = mount({ initialTopic: "billing" });
    const spies = attach(m, -40);
    m.press("other");
    expect(spies.scrolls).toEqual([{ block: "start" }]);
    expect(spies.focuses).toHaveLength(1);
  });

  it("from 768 (the form beside the cards, its top on screen): no scroll, the page stays still; the first field is focused", () => {
    const m = mount({ initialTopic: "billing" });
    const spies = attach(m, 240);
    m.press("help");
    expect(spies.scrolls).toEqual([]);
    expect(spies.focuses).toEqual([{ preventScroll: false }]);
  });

  it("sequence: every press focuses again (a second press, the same card again); typing moves nothing", () => {
    const m = mount({ initialTopic: "billing" });
    const spies = attach(m, 240);
    m.press("help");
    m.press("help");
    m.type("contact-name", "Maria");
    expect(spies.focuses).toHaveLength(2);
  });

  it("a page opened on ?topic= moves nothing until a card is pressed (focus is the visitor's, not the page's)", () => {
    const m = mount({ initialTopic: "more-orgs" });
    const spies = attach(m, 900);
    m.type("contact-name", "Maria");
    m.type("contact-message", "Hello");
    expect(spies.scrolls).toEqual([]);
    expect(spies.focuses).toEqual([]);
  });
});
