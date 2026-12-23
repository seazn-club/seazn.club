// The share panel on /me (spec 2026-12-22 player home, Part 2 and what follows it): one panel, opened from the header and from the
// Settings tab. What the server decides is usecases/__tests__/player-profile.test.ts's; this is what the player is shown and sends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { DictProvider } from "@/components/i18n/dict-provider";
import { slimSwitch, type SlimSwitchProps } from "@/components/sponsors/slim-switch";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ConsentCard } from "../consent-card";
import { ConsentsContext, type Consents } from "../consents";
import { ProfileSharePanel, type ProfileSharePanelProps } from "../profile-share-panel";
import { ProfileShareProvider, ProfileShareRow, ShareProfileButton } from "../profile-share";

type Profile = ProfileSharePanelProps["profile"];

const DICTS = { en, es, fr, nl } as unknown as Record<Locale, Dict>;
const NEVER_ON: Profile = { blocked: null, needs_dob: false, on: false, switched_on: false, slug: null, name: null, suggested_name: "Ada Player" };
const ON: Profile = { blocked: null, needs_dob: false, on: true, switched_on: true, slug: "ada-player", name: "Ada Player", suggested_name: null };
const OFF: Profile = { ...ON, on: false, switched_on: false };

type Person = Parameters<typeof ProfileShareProvider>[0]["persons"][number];
const person = (over: Partial<Person> & { id: string }): Person => ({
  full_name: "Ada P.", org_id: "org-a", org_name: "Riverside", lane: "player", consent: { public_name: true }, consent_locked: false,
  hasPhotoFeature: true, photo: null, ...over,
});

interface Sent { url: string; method: string; body: unknown }
let sent: Sent[] = [];
/** What the server holds, for whoever asks; null while it cannot be reached. */
let stored: { profile: Profile; persons: readonly Person[] } | null;
let asked = 0;
/** What a read waits for. */
let held: Promise<unknown> = Promise.resolve();
interface Answer {
  status?: number; data?: unknown; code?: string; message?: string;
  /** The connection drops before it, or halfway. */
  lost?: true; cut?: true;
}
/** Each change in turn gets the next answer; the last one stays. */
let answers: [Answer, ...Answer[]];
const answer = (...given: [Answer, ...Answer[]]) => {
  answers = given;
};
async function server(url: string, init: RequestInit): Promise<Response> {
  active(); // What the wait for an answer does to focus.
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (init.method === undefined) {
    asked++;
    const now = stored;
    await held;
    if (now === null) throw new TypeError("Failed to fetch");
    return reply({ ok: true, data: url.endsWith("/persons") ? now.persons : now.profile });
  }
  sent.push({ url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined });
  const a = answers.length > 1 ? answers.shift()! : answers[0];
  await new Promise((r) => setTimeout(r));
  whileSaving = active();
  if (a.lost) throw new TypeError("Failed to fetch");
  if (a.cut) return new Response('{"ok":true,"data":{"blo', { status: 200 });
  const status = a.status ?? 200;
  return reply(status < 400 ? { ok: true, data: a.data } : { ok: false, error: { code: a.code, message: a.message ?? "server words" } }, status);
}

/** Where focus was while the last change was being saved. */
let whileSaving: unknown = null;

/** As much of a page as the panel asks for: which part has focus, and the events of coming back to it. */
const BODY = {};
let focusAt: string | null = null;
let inPage: () => ReactElement[] = () => [];
let heard: (() => void)[] = [];
/** A part's id, or its test id where it needs none. */
const partOf = (el: ReactElement) => (propsOf(el).id ?? propsOf(el)["data-testid"]) as string | undefined;
const inPagePart = (id: string) => inPage().find((el) => typeof el.type === "string" && partOf(el) === id);
/** Whether focus can be there: a browser takes it off what is gone, and off a disabled button, which cannot be given it either. */
const canHold = (id: string) => {
  const el = inPagePart(id);
  return el !== undefined && propsOf(el).disabled !== true;
};
const active = () => {
  if (focusAt !== null && !canHold(focusAt)) focusAt = null;
  return focusAt === null ? BODY : { id: focusAt };
};
const part = (id: string) => ({ id, focus: () => { if (inPagePart(id) === undefined || canHold(id)) focusAt = id; } });

/** The dialog's body and its footer, and the switches in them drawn out. */
const whole = (node: ReactNode): ReactElement[] =>
  walk(node).flatMap((el) => [
    el,
    ...walk((propsOf(el).footer as ReactNode) ?? null),
    // By name: a test that loads the page afresh has a switch of its own.
    ...((el.type as { name?: string }).name === slimSwitch.name ? walk(slimSwitch(propsOf(el) as unknown as SlimSwitchProps)) : []),
  ]);

/** What a player does in the panel, and what it then says. */
function drive(tree: () => ReactElement[]) {
  const find = (testId: string) => tree().find((e) => propsOf(e)["data-testid"] === testId);
  const get = (testId: string) => {
    const el = find(testId);
    if (!el) throw new Error(`no ${testId} in the panel: ${tree().map((e) => propsOf(e)["data-testid"]).filter(Boolean).join(", ")}`);
    return el;
  };
  return {
    find, get,
    words: () => tree().slice(0, 1).flatMap((e) => [textOf(e), textOf(propsOf(e).footer as ReactNode)]).join(" ").replace(/\s+/g, " "),
    type: (testId: string, value: string) => (propsOf(get(testId)).onChange as (e: unknown) => void)({ target: { value } }),
    press: (testId: string) => {
      focusAt = partOf(get(testId))!;
      (propsOf(get(testId)).onClick as () => void)();
    },
    /** Enter in a field, or the button that belongs to the form. */
    submit: () => (propsOf(get("me-share-form")).onSubmit as (e: unknown) => void)({ preventDefault: () => undefined }),
    settled: () => vi.waitFor(() => expect(propsOf(get("me-share-form"))["aria-busy"]).toBe(false)),
  };
}

/** The panel alone, on what it is given. */
function mountPanel(over: Partial<ProfileSharePanelProps> = {}, options: { clientMount?: boolean } = {}) {
  const onLocked = vi.fn();
  const consents: Consents = { of: (p) => p.consent, errors: {}, set: vi.fn(), read: async () => null };
  const give = (more: Partial<ProfileSharePanelProps>) => {
    props = { ...props, ...more };
    panel.rerender(props);
  };
  let props: ProfileSharePanelProps = {
    profile: NEVER_ON, standing: "known", persons: [person({ id: "p1" })], consents, readOnly: false, onClose: () => undefined, onLocked,
    onProfile: (profile) => give({ profile, standing: "known" }),
    onRead: async () => {
      give({ standing: "checking" });
      const now = stored?.profile ?? null;
      await Promise.resolve();
      give(now === null ? { standing: "unknown" } : { profile: now, standing: "known" });
      return now;
    },
    ...over,
  };
  inPage = () => [];
  const panel = renderIsland(ProfileSharePanel, props, whole, options);
  inPage = panel.tree;
  return { ...drive(panel.tree), onLocked, consents };
}

/** /me with its tabs left out: what holds the link's state, the Settings section, and the panel once it is open. */
function mountPage(loaded: Profile, from = { ProfileShareProvider, ProfileShareRow }) {
  const persons = [person({ id: "p1" })];
  const sentWith = (profile: Profile) => ({ profile, persons, readOnly: false, children: null });
  const page = renderIsland(from.ProfileShareProvider, sentWith(loaded));
  const holder = () => page.tree().find((e) => (propsOf(e).value as { open?: unknown } | undefined)?.open)!;
  const given = () => page.tree().find((e) => (e.type as { name?: string }).name === "ProfileSharePanel");
  let panel: ReturnType<typeof renderIsland<ProfileSharePanelProps>> | null = null;
  const tree = () => {
    const el = given();
    if (!el) return [];
    const props = propsOf(el) as unknown as ProfileSharePanelProps;
    if (panel === null) panel = renderIsland(el.type as typeof ProfileSharePanel, props, whole);
    else panel.rerender(props);
    return panel.tree();
  };
  return {
    ...drive(tree),
    open: (button = part("opener")) => (propsOf(holder()).value as { open: (e: unknown) => void }).open({ currentTarget: button }),
    close: () => (propsOf(given()!).onClose as () => void)(),
    /** The page is read again, and brings this. */
    refreshed: (profile: Profile) => page.rerender(sentWith(profile)),
    /** What the Settings section says. */
    section: () =>
      renderToStaticMarkup(<DictProvider dict={DICTS.en} locale="en">{cloneElement(holder(), {}, <from.ProfileShareRow />)}</DictProvider>),
  };
}

beforeEach(() => {
  [sent, asked, held, stored, focusAt, heard] = [[], 0, Promise.resolve(), { profile: NEVER_ON, persons: [] }, null, []];
  answer({ status: 500, code: "INTERNAL" });
  inPage = () => [];
  vi.stubGlobal("fetch", vi.fn(server));
  const hears = { addEventListener: (_: string, back: () => void) => void heard.push(back), removeEventListener: () => undefined };
  vi.stubGlobal("window", { ...hears, location: { origin: "https://site.test" } });
  vi.stubGlobal("document", {
    ...hears, body: BODY, visibilityState: "visible",
    get activeElement() { return active(); },
    getElementById: (id: string) => (inPagePart(id) ? part(id) : null),
    querySelector: (what: string) => (what === 'main a[aria-current="page"]' ? part("open tab") : null),
  });
  refresh.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("who can share a profile", () => {
  const render = (profile: ProfileSharePanelProps["profile"]) =>
    renderToStaticMarkup(
      <DictProvider dict={DICTS.en} locale="en">
        <ProfileShareProvider profile={profile} persons={[person({ id: "p1" })]} readOnly={false}>
          <header><ShareProfileButton /></header>
          <ProfileShareRow />
        </ProfileShareProvider>
      </DictProvider>,
    );
  const parts = (html: string) => {
    const [header, row] = html.split("</header>") as [string, string];
    return { header: header.includes(en["me.share.button"]), row };
  };

  it("a player: a button in the header, and a row in the settings that says whether the link is on", () => {
    for (const [profile, says] of [[NEVER_ON, "me.share.off"], [ON, "me.share.on"]] as const) {
      const { header, row } = parts(render(profile));
      expect(header).toBe(true);
      expect(row).toContain(en[says]);
      expect(row).toContain(`>${en["me.share.button"]}</button>`);
    }
  });

  it("under 16: no way in, and the settings say who decides", () => {
    const { header, row } = parts(render({ ...OFF, blocked: "under_16" }));
    expect(header).toBe(false);
    expect(row).toContain(en["me.share.locked"]);
    expect(row).not.toContain("<button");
  });

  it("under 16 with a link that was on: the settings say it can open again, and let them turn it off", () => {
    const { header, row } = parts(render({ ...ON, on: false, blocked: "under_16" }));
    expect(header).toBe(false);
    for (const says of ["me.share.locked", "me.share.closed", "me.share.button"] as const) expect(row).toContain(en[says]);
  });

  it("no player record: nothing at all", () => {
    expect(parts(render({ ...NEVER_ON, blocked: "no_player_record" }))).toEqual({ header: false, row: "" });
  });
});

describe("the one panel the header and the settings open", () => {
  beforeEach(() => {
    inPage = () => [<button key="opener" id="opener" />];
  });

  it("opens, with focus on what opened it for the dialog to hand back, and closes", () => {
    const page = mountPage(NEVER_ON);
    expect(page.words()).toBe("");
    page.open();
    // Safari does not focus a pressed button, and the dialog hands focus back to what had it.
    expect(focusAt).toBe("opener");
    expect(page.words()).toContain(en["me.share.link"]);
    page.close();
    expect(page.words()).toBe("");
  });

  it("closed after the button that opened it is gone, leaves focus on the open tab", () => {
    const page = mountPage(NEVER_ON);
    page.open();
    page.close();
    expect(focusAt, "still there: the dialog's to hand back").toBe("opener");
    page.open();
    inPage = () => [];
    page.close();
    expect(focusAt).toBe("open tab");
  });
});

/** What is stored may not be what the page was sent with. */
describe("the link's state is the stored one", () => {
  const comeBack = () => heard.forEach((back) => back());
  const EITHER = [en["me.share.on"], en["me.share.off"]];
  const saysNeither = (words: string) => EITHER.every((says) => !words.includes(says));

  it("opened in a tab older than the link: it says it is checking, does nothing meanwhile, then is right", async () => {
    vi.resetModules();
    const page = mountPage(NEVER_ON, await import("../profile-share"));
    expect([page.section().includes(en["me.share.off"]), asked], "the first /me of a visit is as it came").toEqual([true, 0]);

    stored = { profile: { ...ON, name: "Ada C." }, persons: [person({ id: "p1", consent: { public_name: false } })] };
    page.open();
    expect(page.words()).toContain(en["me.share.checking"]);
    expect(saysNeither(page.words()) && saysNeither(page.section())).toBe(true);
    expect([page.find("me-share-switch"), page.find("me-share-club-org-a")]).toEqual([undefined, undefined]);
    expect(propsOf(page.get("me-share-turn-on"))["aria-disabled"]).toBe(true);
    page.submit();

    await vi.waitFor(() => expect(page.words()).toContain(en["me.share.on"]));
    expect(page.section()).toContain(en["me.share.on"]);
    expect(propsOf(page.get("me-share-switch"))["aria-checked"]).toBe(true);
    expect(propsOf(page.get("me-share-name")).value).toBe("Ada C.");
    expect(propsOf(page.get("me-share-club-org-a"))["aria-checked"]).toBe(false);
    expect(sent).toEqual([]);
  });

  it("back on /me, drawn again from what it was first sent with: the same, before anything is opened", async () => {
    mountPage(NEVER_ON);
    for (const [now, says] of [[ON, "me.share.on"], [OFF, "me.share.off"]] as const) {
      stored = { profile: now, persons: [] };
      const again = mountPage(now.on ? NEVER_ON : ON);
      expect(again.section()).toContain(en["me.share.checking"]);
      expect(saysNeither(again.section())).toBe(true);
      await vi.waitFor(() => expect(again.section()).toContain(en[says]));
    }
  });

  it("back in the tab: read again, a hidden tab not", async () => {
    const page = mountPage(NEVER_ON);
    await vi.waitFor(() => expect(page.section()).toContain(en["me.share.off"]));
    stored = { profile: ON, persons: [] };
    const before = asked;
    vi.stubGlobal("document", { ...document, visibilityState: "hidden" });
    comeBack();
    expect(asked).toBe(before);
    vi.stubGlobal("document", { ...document, visibilityState: "visible" });
    comeBack();
    await vi.waitFor(() => expect(page.section()).toContain(en["me.share.on"]));
  });

  it("the page itself read again: the link with it", async () => {
    const page = mountPage(NEVER_ON);
    await vi.waitFor(() => expect(page.section()).toContain(en["me.share.off"]));
    stored = { profile: ON, persons: [] };
    page.refreshed({ ...NEVER_ON });
    expect(page.section()).toContain(en["me.share.checking"]);
    await vi.waitFor(() => expect(page.section()).toContain(en["me.share.on"]));
  });

  it("out of reach: it says it could not check, and tries again when asked", async () => {
    const page = mountPage(ON);
    stored = null;
    page.open();
    await vi.waitFor(() => expect(page.words()).toContain(en["me.share.unknown"]));
    expect(saysNeither(page.words()) && saysNeither(page.section())).toBe(true);
    expect(page.find("me-share-switch")).toBeUndefined();
    stored = { profile: OFF, persons: [] };
    page.press("me-share-retry");
    await vi.waitFor(() => expect(page.words()).toContain(en["me.share.off"]));
    expect(page.find("me-share-retry")).toBeUndefined();
  });

  it("a read that a change overtook is not taken for the newer of the two", async () => {
    const page = mountPage(NEVER_ON);
    page.open();
    await vi.waitFor(() => expect(page.words()).toContain(en["me.share.off"]));
    answer({ data: ON });
    let arrive: (_: unknown) => void = () => undefined;
    held = new Promise((r) => (arrive = r));
    page.submit(); // On its way when the player looks away and back, which reads what was stored before it.
    comeBack();
    await vi.waitFor(() => expect(page.words()).toContain(en["me.share.on"]));
    arrive(null);
    await new Promise((r) => setTimeout(r));
    expect(page.words()).toContain(en["me.share.on"]);
  });

  it("nor for the newer of two club switches", async () => {
    const [hidden, shown] = [person({ id: "p1", consent: { public_name: false } }), person({ id: "p1" })];
    stored = { profile: ON, persons: [hidden] };
    const page = mountPage(ON);
    page.open();
    const club = () => propsOf(page.get("me-share-club-org-a"))["aria-checked"];
    await vi.waitFor(() => expect(club()).toBe(false));
    answer({ data: shown });
    let arrive: (_: unknown) => void = () => undefined;
    held = new Promise((r) => (arrive = r));
    page.press("me-share-club-org-a");
    comeBack();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((r) => setTimeout(r)); // The save is answered; the read, sent before it was, is not yet.
    stored = { profile: ON, persons: [shown] };
    arrive(null);
    await vi.waitFor(() => expect(page.find("me-share-club-org-a")).toBeDefined());
    expect(club()).toBe(true);
  });
});

describe("turning the link on", () => {
  it("shows the address the name will give, and sends the name; then the link, to copy and to look at", async () => {
    const panel = mountPanel();
    expect(propsOf(panel.get("me-share-name")).value).toBe("Ada Player");
    expect(panel.words()).toContain("/p/ada-player");
    panel.type("me-share-name", "  Ada Lovelace ");
    expect(panel.words()).toContain("/p/ada-lovelace");
    expect(panel.find("me-share-copy")).toBeUndefined();

    answer({ data: { ...ON, slug: "ada-lovelace-7kfm", name: "Ada Lovelace" } });
    panel.submit();
    await panel.settled();
    expect(sent).toEqual([{ url: "/api/v1/me/player-profile", method: "PUT", body: { name: "Ada Lovelace", replaces: null } }]);
    expect(panel.words()).toContain(en["me.share.on"]);
    expect(String(propsOf(panel.get("me-share-address")).value)).toMatch(/\/p\/ada-lovelace-7kfm$/);
    expect(propsOf(panel.get("me-share-preview"))).toMatchObject({ href: "/p/ada-lovelace-7kfm", target: "_blank" });
    expect(panel.find("me-share-turn-on")).toBeUndefined();
  });

  it("a name that gives away the player's email is not offered: they type one", () => {
    const panel = mountPanel({ profile: { ...NEVER_ON, suggested_name: null } });
    expect(propsOf(panel.get("me-share-name")).value).toBe("");
    answer({ data: ON });
    panel.submit();
    expect(panel.words()).toContain(en["me.share.error.name"]);
    expect(propsOf(panel.get("me-share-name"))["aria-invalid"]).toBe(true);
    expect(sent).toEqual([]);
  });

  it("the address it had is the one it gets again, whatever the name is now", () => {
    const panel = mountPanel({ profile: OFF });
    panel.type("me-share-name", "Somebody Else");
    expect(panel.words()).toContain("/p/ada-player");
    expect(panel.words()).not.toContain("somebody-else");
  });

  it("says which name it goes in place of, and when another was chosen since, keeps that one and says so", async () => {
    answer({ data: ON }, { data: { ...ON, name: "Ada C." } });
    const [same, older] = [mountPanel({ profile: { ...OFF, name: "Ada P." } }), mountPanel({ profile: { ...OFF, name: "Ada P." } })];
    for (const panel of [same, older]) {
      panel.type("me-share-name", "Ada Player");
      panel.submit();
      await vi.waitFor(() => expect(panel.words()).toContain(en["me.share.on"]));
    }
    expect(sent.map((s) => s.body)).toEqual([{ name: "Ada Player", replaces: "Ada P." }, { name: "Ada Player", replaces: "Ada P." }]);
    expect([same, older].map((panel) => [propsOf(panel.get("me-share-name")).value, panel.words().includes(en["me.share.name.kept"])])).toEqual([
      ["Ada Player", false], ["Ada C.", true],
    ]);
  });

  it("the switch does what the button does, once however often it is pressed", async () => {
    answer({ data: ON });
    const panel = mountPanel();
    panel.press("me-share-switch");
    panel.submit();
    await panel.settled();
    expect(sent).toHaveLength(1);
    expect(propsOf(panel.get("me-share-switch"))["aria-checked"]).toBe(true);
  });

  it("not saved: it says so, and stays off with what was typed", async () => {
    answer({ status: 500, code: "INTERNAL" });
    const panel = mountPanel();
    panel.type("me-share-name", "Ada L.");
    panel.submit();
    await panel.settled();
    expect(panel.words()).toContain(en["me.share.error.failed"]);
    expect(panel.words()).toContain(en["me.share.off"]);
    expect(propsOf(panel.get("me-share-name")).value).toBe("Ada L.");
  });

  it("no longer in a team or a draw: it says that", async () => {
    answer({ status: 403, code: "PROFILE_NO_PLAYER_RECORD" });
    const panel = mountPanel();
    panel.submit();
    await panel.settled();
    expect(panel.words()).toContain(en["me.share.error.noRecord"]);
  });
});

describe("the date of birth", () => {
  const NEEDED: Profile = { ...NEVER_ON, needs_dob: true };
  /** A birthday `years` ago to the day, so the age is the same whenever this runs. */
  const born = (years: number) => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() - years, d.getUTCMonth(), Math.min(d.getUTCDate(), 28));
    return d.toISOString().slice(0, 10);
  };

  it("is asked only where it is needed, with the reason and who will see it", () => {
    expect(mountPanel().find("me-share-dob")).toBeUndefined();
    const panel = mountPanel({ profile: NEEDED });
    expect(panel.find("me-share-dob")).toBeDefined();
    expect(panel.words()).toContain(en["me.share.dob.why"]);
  });

  it("goes with the name, and is not asked again", async () => {
    answer({ data: ON });
    const panel = mountPanel({ profile: NEEDED });
    panel.type("me-share-dob", born(16));
    panel.submit();
    await panel.settled();
    expect(sent.map((s) => s.body)).toEqual([{ name: "Ada Player", replaces: null, dob: born(16) }]);
    expect(panel.find("me-share-dob")).toBeUndefined();
  });

  it("left out, or no player's: it says so beside the field, and nothing is sent", () => {
    answer({ data: ON });
    const panel = mountPanel({ profile: NEEDED });
    panel.submit();
    expect(panel.words()).toContain(en["register.errors.dob"]);
    panel.type("me-share-dob", born(1));
    panel.submit();
    expect(panel.words()).toContain(en["me.share.error.dob"]);
    expect(propsOf(panel.get("me-share-dob"))["aria-invalid"]).toBe(true);
    expect(sent).toEqual([]);
  });

  it("under 16 is asked about first, because only an organiser can put it right; a slip can be corrected", async () => {
    answer({ data: ON });
    const panel = mountPanel({ profile: NEEDED });
    panel.type("me-share-dob", born(15));
    panel.submit();
    expect(sent).toEqual([]);
    expect(panel.words()).toContain(en["me.share.dob.under16.after"]);
    expect(panel.find("me-share-name")).toBeUndefined();
    panel.press("me-share-dob-change");
    expect(propsOf(panel.get("me-share-dob")).value).toBe(born(15));
    panel.type("me-share-dob", born(30));
    panel.submit();
    await panel.settled();
    expect(sent.map((s) => s.body)).toEqual([{ name: "Ada Player", replaces: null, dob: born(30) }]);
  });

  it("confirmed under 16: the date is sent, the panel says who decides now, and the page behind it is read again", async () => {
    answer({ status: 403, code: "CONSENT_LOCKED" });
    const panel = mountPanel({ profile: NEEDED });
    panel.type("me-share-dob", born(15));
    panel.submit();
    panel.press("me-share-dob-save");
    await vi.waitFor(() => expect(panel.words()).toContain(en["me.share.locked"]));
    expect(sent.map((s) => s.body)).toEqual([{ name: "Ada Player", replaces: null, dob: born(15) }]);
    expect(panel.onLocked).toHaveBeenCalledTimes(1);
    for (const gone of ["me-share-form", "me-share-turn-on", "me-share-switch", "me-share-dob-save"]) expect(panel.find(gone), gone).toBeUndefined();
  });

  it("refused because a club holds one that cannot be right: it says the club has to correct it", async () => {
    answer({ status: 422, code: "PROFILE_DOB_AT_CLUB" });
    const panel = mountPanel({ profile: NEEDED });
    panel.type("me-share-dob", born(30));
    panel.submit();
    await panel.settled();
    expect(panel.words()).toContain(en["me.share.error.dobAtClub"]);
  });

  it("a club's date removed since the page loaded: the panel asks for one after all", async () => {
    answer({ status: 422, code: "PROFILE_DOB_NEEDED" });
    const panel = mountPanel();
    panel.submit();
    await panel.settled();
    expect(panel.find("me-share-dob")).toBeDefined();
    expect(panel.words()).toContain(en["register.errors.dob"]);
  });
});

describe("with the link on", () => {
  it("a new name is saved by itself, and the address is said to stay", async () => {
    const panel = mountPanel({ profile: ON });
    expect(panel.find("me-share-name-save")).toBeUndefined();
    panel.type("me-share-name", "Ada Lovelace");
    expect(panel.find("me-share-name-save")).toBeDefined();
    expect(panel.words()).toContain(en["me.share.address.same"].split("{address}")[1]);
    answer({ data: { ...ON, name: "Ada Lovelace" } });
    panel.submit();
    await panel.settled();
    expect(sent).toEqual([{ url: "/api/v1/me/player-profile", method: "PATCH", body: { name: "Ada Lovelace" } }]);
    expect(panel.words()).toContain(en["me.share.name.saved"]);
    expect(panel.find("me-share-name-save")).toBeUndefined();
  });

  it("the switch turns it off", async () => {
    answer({ data: OFF });
    const panel = mountPanel({ profile: ON });
    panel.press("me-share-switch");
    await panel.settled();
    expect(sent).toEqual([{ url: "/api/v1/me/player-profile", method: "DELETE", body: undefined }]);
    expect(panel.words()).toContain(en["me.share.off"]);
    expect(panel.find("me-share-copy")).toBeUndefined();
  });

  it("copies the link, and says when the browser would not", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const panel = mountPanel({ profile: ON }, { clientMount: true });
    expect(propsOf(panel.get("me-share-address")).value).toBe("site.test/p/ada-player");
    panel.press("me-share-copy");
    await vi.waitFor(() => expect(panel.words()).toContain(en["me.share.copied"]));
    expect(writeText).toHaveBeenCalledWith("https://site.test/p/ada-player");
    vi.stubGlobal("navigator", {});
    panel.press("me-share-copy");
    await vi.waitFor(() => expect(panel.words()).toContain(en["me.share.copyFailed"]));
  });
});

describe("closed because of a date of birth a club gave", () => {
  it.each([
    ["one that cannot be right", { ...ON, on: false, needs_dob: true }, { ...OFF, needs_dob: true }],
    ["one under 16", { ...ON, on: false, blocked: "under_16" }, { ...OFF, blocked: "under_16" }],
  ] satisfies [string, Profile, Profile][])("%s: it says it can open again, and the switch still turns it off", async (_, closed, after) => {
    answer({ data: after });
    const panel = mountPanel({ profile: closed });
    expect(panel.words()).toContain(en["me.share.closed"]);
    expect(propsOf(panel.get("me-share-switch"))["aria-checked"]).toBe(true);
    panel.press("me-share-switch");
    await vi.waitFor(() => expect(panel.words()).not.toContain(en["me.share.closed"]));
    expect(sent.map((s) => s.method)).toEqual(["DELETE"]);
    // Under 16 there is nothing left to press.
    expect(panel.find("me-share-switch") !== undefined).toBe(after.blocked === null);
  });
});

describe("a change whose answer does not come back whole", () => {
  const RENAMED: Profile = { ...ON, name: "Ada Lovelace" };
  const CHANGES = {
    "turning it on": { from: NEVER_ON, to: ON, does: (panel: ReturnType<typeof mountPanel>) => panel.submit(), says: en["me.share.on"] },
    "turning it off": { from: ON, to: OFF, does: (panel: ReturnType<typeof mountPanel>) => panel.press("me-share-switch"), says: en["me.share.off"] },
    "a new name": {
      from: ON, to: RENAMED, says: en["me.share.name.saved"],
      does: (panel: ReturnType<typeof mountPanel>) => {
        panel.type("me-share-name", "Ada Lovelace");
        panel.submit();
      },
    },
  };
  it.each(Object.entries(CHANGES))("%s: what is stored says whether it was saved", async (_, { from, to, does, says }) => {
    for (const broken of [{ lost: true }, { cut: true }, { status: 500, code: "INTERNAL" }] satisfies Answer[]) {
      answer(broken);
      stored = { profile: to, persons: [] };
      const saved = mountPanel({ profile: from });
      does(saved);
      await vi.waitFor(() => expect(saved.words(), JSON.stringify(broken)).toContain(says));
      expect(saved.words()).not.toContain(en["me.share.error.failed"]);

      stored = { profile: from, persons: [] };
      const not = mountPanel({ profile: from });
      does(not);
      await vi.waitFor(() => expect(not.words(), JSON.stringify(broken)).toContain(en["me.share.error.failed"]));
      expect(not.words()).not.toContain(says);

      stored = null;
      const nobodyKnows = mountPanel({ profile: from });
      does(nobodyKnows);
      await vi.waitFor(() => expect(nobodyKnows.words(), JSON.stringify(broken)).toContain(en["me.share.unknown"]));
      expect(nobodyKnows.words()).not.toContain(en["me.share.error.failed"]);
    }
  });
});

describe("the keyboard stays in the dialog", () => {
  const NEEDED: Profile = { ...NEVER_ON, needs_dob: true };
  type Panel = ReturnType<typeof mountPanel>;
  const FAILS: Answer = { status: 500, code: "INTERNAL" };
  it.each<[string, Profile, Answer, (panel: Panel) => void, (id: string) => boolean]>([
    ["turning the link off", ON, { data: OFF }, (p) => p.press("me-share-switch"), (id) => id.endsWith("-switch")],
    ["turning it off fails", ON, FAILS, (p) => p.press("me-share-switch"), (id) => id.endsWith("-switch")],
    ["turning it on", NEVER_ON, { data: ON }, (p) => p.submit(), (id) => id.endsWith("-copy")],
    ["turning it on fails", NEVER_ON, FAILS, (p) => p.submit(), (id) => id === "me-share-turn-on"],
    ["a date is refused after the question", NEEDED, { status: 422, code: "PROFILE_DOB_AT_CLUB" }, (p) => {
      p.type("me-share-dob", `${new Date().getUTCFullYear() - 12}-01-01`);
      p.submit();
      p.press("me-share-dob-save");
    }, (id) => id.endsWith("-dob")],
  ])("%s", async (_, profile, given, does, stays) => {
    answer(given);
    stored = { profile, persons: [] };
    const panel = mountPanel({ profile });
    focusAt = "me-share-turn-on";
    does(panel);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await panel.settled();
    expect(whileSaving, "while it is saved").not.toBe(BODY);
    await vi.waitFor(() => expect(active()).not.toBe(BODY));
    expect(stays((active() as { id: string }).id), JSON.stringify(active())).toBe(true);
  });
});

describe("the clubs", () => {
  const persons = [
    person({ id: "p1", consent: {} }),
    person({ id: "p2", full_name: "Ada Player", consent: { public_name: true } }),
    person({ id: "p3", org_id: "org-b", org_name: "Hillside", consent: {} }),
    // None of these is where the player plays.
    person({ id: "ref", org_id: "org-c", org_name: "Referees", lane: "official", hasPhotoFeature: false }),
    person({ id: "quick", org_id: "00000000-0000-4000-8000-00000000a001", org_name: "Quick match" }),
  ];
  const clubs = (panel: ReturnType<typeof mountPanel>) => {
    const rows: [string, unknown][] = [];
    for (const id of ["org-a", "org-b", "org-c", "00000000-0000-4000-8000-00000000a001"]) {
      const at = panel.find(`me-share-club-${id}`);
      if (at) rows.push([id, propsOf(at)["aria-checked"]]);
    }
    return rows;
  };

  it("one switch a club, on when every record of the player's there shows its name; it sets them all", () => {
    const panel = mountPanel({ persons });
    expect(clubs(panel)).toEqual([["org-a", false], ["org-b", false]]);
    expect(panel.words()).toContain("Listed as Ada P., Ada Player");
    panel.press("me-share-club-org-a");
    expect(vi.mocked(panel.consents.set).mock.calls).toEqual([[["p1", "p2"], "public_name", true]]);
  });

  it("says the page would be empty while the name shows nowhere, on or off", () => {
    for (const profile of [NEVER_ON, ON]) {
      expect(mountPanel({ profile, persons }).words()).toContain(en["me.share.clubs.nowhere"]);
      expect(mountPanel({ profile }).words()).not.toContain(en["me.share.clubs.nowhere"]);
    }
  });

  it("says under the club when its switch would not save", () => {
    const consents: Consents = { of: (p) => p.consent, errors: { p3: "" }, set: vi.fn(), read: async () => null };
    const panel = mountPanel({ persons, consents });
    expect(panel.words()).toMatch(new RegExp(`Hillside.*${en["me.share.error.failed"]}`));
    expect(panel.words()).not.toMatch(new RegExp(`Riverside.*${en["me.share.error.failed"]}.*Hillside`));
  });

  it("is the same switch as the one in the settings: changed in one, it is changed in the other", async () => {
    answer({ data: { ...persons[0], consent: { public_name: true } } });
    const provider = renderIsland(ProfileShareProvider, { profile: ON, persons, readOnly: false, children: null });
    const consents = () => propsOf(provider.tree().find((e) => e.type === ConsentsContext || (e.type as { _context?: unknown })._context === ConsentsContext)!).value as Consents;
    const ticks = () =>
      [...renderToStaticMarkup(<ConsentsContext value={consents()}><ConsentCard persons={persons.slice(0, 1)} /></ConsentsContext>)
        .matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => m[0].includes("checked"));
    expect(ticks()).toEqual([false, false]);
    consents().set(["p1"], "public_name", true);
    expect(ticks()).toEqual([true, false]);
    await vi.waitFor(() => expect(sent).toEqual([{ url: "/api/v1/me/persons/p1/consent", method: "PATCH", body: { public_name: true } }]));
  });
});

it("a staff view: everything to read, nothing to change", () => {
  answer({ data: ON });
  let locked = 0;
  for (const profile of [ON, NEVER_ON, { ...NEVER_ON, needs_dob: true }]) {
    const panel = mountPanel({ profile, readOnly: true });
    expect(panel.words()).toContain(en["me.share.staff"]);
    for (const id of ["me-share-switch", "me-share-name", "me-share-dob", "me-share-turn-on", "me-share-club-org-a"]) {
      const control = panel.find(id);
      if (!control) continue;
      expect(propsOf(control).disabled, id).toBe(true);
      locked++;
    }
    panel.submit();
  }
  expect(locked).toBe(12);
  expect(sent).toEqual([]);
  const card = renderToStaticMarkup(<ConsentCard persons={[person({ id: "p1" })]} readOnly />);
  expect([...card.matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => m[0].includes("disabled"))).toEqual([true, true]);
  expect(card).toContain(en["me.share.staff"]);
});

it("reads whole in each language, off and on", () => {
  let read = 0;
  for (const locale of ["en", "es", "fr", "nl"] as const) {
    for (const [profile, standing] of [[{ ...NEVER_ON, needs_dob: true }, "known"], [ON, "known"], [ON, "checking"]] as const) {
      const html = renderToStaticMarkup(
        <DictProvider dict={DICTS[locale]} locale={locale}>
          <ProfileSharePanel profile={profile} standing={standing} persons={[person({ id: "p1", consent: {} })]} consents={{ of: (p) => p.consent, errors: {}, set: () => undefined, read: async () => null }}
            readOnly={false} onProfile={() => undefined} onRead={async () => null} onLocked={() => undefined} onClose={() => undefined} />
        </DictProvider>,
      );
      expect(html.replaceAll("&#x27;", "'"), locale).toContain(DICTS[locale]["me.share.clubs.nowhere"] as string);
      // A key with no words shows as itself: in the text, or as an attribute's whole value.
      expect(html, locale).not.toMatch(/\{\w+\}|me\.share\.|="[a-z]+(\.\w+)+"/);
      read++;
    }
  }
  expect(read).toBe(12);
});
