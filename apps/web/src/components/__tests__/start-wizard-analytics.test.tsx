// What the /start wizard tells analytics: one `start_step_viewed` per step that comes on screen, and the campaign tags on the
// send. The real island, its real model, the real `track` and the real consent rules; stood in are PostHog's client, the
// network call, the Turnstile widget and the copy (keys, not words: start-wizard-i18n.test.tsx reads those).
//
// React's `useEffect` is wrapped so a test can run every effect twice, as Strict Mode does on mount (the hook harness has no
// Strict Mode of its own). Sport: Table Tennis, whose key and catalogue name differ, so a test can tell which one was sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const strict = vi.hoisted(() => ({ on: false }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const useEffect: typeof actual.useEffect = (create, deps) =>
    actual.useEffect(() => {
      const cleanup = create();
      if (!strict.on) return cleanup;
      cleanup?.();
      return create();
    }, deps);
  return { ...actual, useEffect };
});
// Like the SDK, it hears an event only while it is opted in.
const posthog = vi.hoisted(() => {
  const client = {
    __loaded: true,
    on: false,
    heard: [] as { event: string; properties?: Record<string, unknown> }[],
    capture: (event: string, properties?: Record<string, unknown>): void => {
      if (client.on) client.heard.push({ event, properties });
    },
    opt_in_capturing: (): void => {
      client.on = true;
    },
    opt_out_capturing: (): void => {
      client.on = false;
    },
  };
  return client;
});
vi.mock("posthog-js", () => ({ default: posthog }));
const net = vi.hoisted(() => ({ bodies: [] as Record<string, unknown>[] }));
vi.mock("@/lib/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client")>()),
  api: async (_url: string, options: { json: Record<string, unknown> }) => {
    net.bodies.push(options.json);
    return { reference: "SZ-4K7Q2M", replaceKey: "k".repeat(43) };
  },
}));
vi.mock("@/components/turnstile-widget", () => ({
  useTurnstile: () => ({ token: () => Promise.resolve(null), reset: () => {} }),
  TurnstileWidget: () => null,
}));
vi.mock("@/components/i18n/dict-provider", () => ({
  useT: () => (key: string) => key,
  usePlural: () => (key: string) => key,
  useLocale: () => "en",
}));

import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { parseStartPrefill } from "@/app/[lang]/(marketing)/start/prefill";
import { recordConsentChoice } from "@/components/cookie-consent";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION, type ConsentChoice } from "@/lib/consent";
import { saveToolHandoff } from "@/lib/marketing/tool-handoff";
import { noteUtm } from "@/lib/utm";
import { CountStepper, StartWizard, type StartWizardProps } from "../start-wizard";

const TODAY = "2026-11-12";
const evt = { preventDefault: () => {} };
type Island = ReturnType<typeof renderIsland<StartWizardProps>>;
const mount = (search: Record<string, string> = {}): Island =>
  renderIsland<StartWizardProps>(StartWizard, { initial: parseStartPrefill(search, TODAY), maxEntrants: 64, today: TODAY, utcDay: "2026-11-13", playSports: [] }, undefined, { hydrate: true });
const find = (island: Island, what: string, test: (el: ReactElement) => boolean): ReactElement => {
  const el = island.tree().find(test);
  if (!el) throw new Error(`no ${what} on this step`);
  return el;
};
const submit = (island: Island) => (propsOf(find(island, "form", (e) => e.type === "form")).onSubmit as (e: typeof evt) => unknown)(evt);
const press = (island: Island, key: string) => (propsOf(find(island, key, (e) => e.type === "button" && textOf(e).includes(key))).onClick as () => void)();
const type = (island: Island, el: ReactElement, value: string) => (propsOf(el).onChange as (e: { target: { value: string } }) => void)({ target: { value } });
const typeEmail = (island: Island, value: string) => type(island, find(island, "email box", (e) => e.type === "input" && propsOf(e).type === "email"), value);

const local = new Map<string, string>();
const tab = new Map<string, string>();
const storage = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => void m.set(k, v),
  removeItem: (k: string) => void m.delete(k),
});
/** A choice an earlier page left behind (the banner itself is `recordConsentChoice`). */
const choose = (choice: ConsentChoice) => {
  local.set(CONSENT_KEY, choice);
  local.set(CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION);
  posthog.on = choice === "accepted";
};
const views = () => posthog.heard.filter(({ event }) => event === "start_step_viewed").map(({ properties }) => properties!);
const steps = () => views().map((v) => v.step);

beforeEach(() => {
  strict.on = false;
  posthog.on = false;
  posthog.heard.length = 0;
  net.bodies = [];
  local.clear();
  tab.clear();
  const location = new URL("https://seaznsports.com/en/start");
  vi.stubGlobal("localStorage", storage(local));
  vi.stubGlobal("sessionStorage", storage(tab));
  vi.stubGlobal("location", location);
  const page = new EventTarget();
  const events = { addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), dispatchEvent: page.dispatchEvent.bind(page) };
  for (const [name, method] of Object.entries(events)) vi.stubGlobal(name, method);
  vi.stubGlobal("window", { location, history: { replaceState: () => {} }, ...events });
  vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
});
afterEach(() => void vi.unstubAllGlobals());

describe("start_step_viewed", () => {
  for (const doubled of [false, true]) {
    it(`once per step that comes on screen, the landing one and Sent included; answers send nothing${doubled ? " (every effect run twice)" : ""}`, async () => {
      strict.on = doubled;
      choose("accepted");
      saveToolHandoff({ eventTitle: "Harbour Vale Open", entrants: ["Ann Lee"], format: "knockout" });
      const island = mount();
      expect(steps(), "the step landed on").toEqual(["sport"]);
      (propsOf(find(island, "Table Tennis chip", (e) => propsOf(e).value === "tabletennis")).onChange as () => void)();
      type(island, find(island, "name box", (e) => e.type === "input" && propsOf(e).placeholder !== undefined), "Harbour Vale Masters");
      expect(steps(), "an answer is not a view").toEqual(["sport"]);

      await submit(island);
      (propsOf(find(island, "count box", (e) => e.type === CountStepper)).onValue as (n: number) => void)(12);
      const league = find(island, "league card", (e) => (propsOf(e).card as { slug?: string } | undefined)?.slug === "league");
      (propsOf(league).onPick as () => void)();
      expect(steps(), "a count or a format is not a view").toEqual(["sport", "size"]);

      press(island, "start.wizard.back");
      await submit(island);
      await submit(island);
      await submit(island);
      typeEmail(island, "sam@harbourvale.org");
      await submit(island);
      press(island, "start.wizard.changeIt");
      expect(steps(), "a step come back to is a new view").toEqual(["sport", "size", "sport", "size", "date", "email", "sent", "email"]);

      expect(views()[0], "as it stood when the step came up").toEqual({ step: "sport", sport: "Badminton", format: expect.any(String), entrants: 16 });
      expect(views()[4], "sport is the word the server's funnel events carry").toEqual({ step: "date", sport: "Table Tennis", format: "league", entrants: 12 });
      expect(net.bodies[0], "premise: the send carried what the events must not").toMatchObject({ name: "Harbour Vale Masters", email: "sam@harbourvale.org", names: ["Ann Lee"] });
      expect(JSON.stringify(posthog.heard)).not.toMatch(/harbour|sam@|ann lee|SZ-|kkk/i);
    });
  }

  it("accepted on a step: that step is sent then, and the next one after it, once each", async () => {
    const island = mount();
    type(island, find(island, "name box", (e) => e.type === "input" && propsOf(e).placeholder !== undefined), "Harbour Vale Masters");
    await submit(island);
    expect(steps(), "no choice made: nothing").toEqual([]);
    recordConsentChoice("accepted");
    expect(steps(), "the step on screen, not the one before it").toEqual(["size"]);
    recordConsentChoice("accepted");
    await submit(island);
    expect(steps()).toEqual(["size", "date"]);
  });

  it("declined: nothing is ever sent; accepted in another tab: the step on screen is", async () => {
    const island = mount({ step: "date" });
    recordConsentChoice("rejected");
    await submit(island);
    expect(steps()).toEqual([]);
    choose("accepted");
    window.dispatchEvent(new Event("storage"));
    expect(steps()).toEqual(["email"]);
  });

  it("a link that opens on a later step counts that step, not the ones before it", () => {
    choose("accepted");
    mount({ sport: "tabletennis", entrants: "8", format: "league", step: "date" });
    expect(views()).toEqual([{ step: "date", sport: "Table Tennis", format: "league", entrants: 8 }]);
  });
});

describe("the send carries the visitor's campaign", () => {
  const SPRING = { utm_source: "newsletter", utm_campaign: "spring-cup" };
  const CAMPAIGN = "/en/pricing?utm_source=newsletter&utm_campaign=spring-cup";
  async function sendFrom(island: Island, email: string) {
    typeEmail(island, email);
    await submit(island);
  }

  it("accepted: on the first send and on the Change-email resend; withdrawn before a resend: not on it", async () => {
    choose("accepted");
    noteUtm(CAMPAIGN);
    const island = mount({ step: "email" });
    await sendFrom(island, "sam@harbourvale.org");
    press(island, "start.wizard.changeIt");
    await sendFrom(island, "sam@harbourvale.com");
    choose("rejected");
    press(island, "start.wizard.changeIt");
    await sendFrom(island, "sam@harbourvale.net");
    expect(net.bodies.map((b) => b.utm)).toEqual([SPRING, SPRING, undefined]);
    expect(net.bodies[2], "no field at all").not.toHaveProperty("utm");
  });

  it("no choice made, or declined: the setup is sent without them", async () => {
    for (const choice of [null, "rejected"] as const) {
      local.clear();
      net.bodies = [];
      if (choice) choose(choice);
      noteUtm(CAMPAIGN);
      await sendFrom(mount({ step: "email" }), "sam@harbourvale.org");
      expect(net.bodies, String(choice)).toHaveLength(1);
      expect(net.bodies[0], String(choice)).not.toHaveProperty("utm");
    }
  });
});
