// The share panel on /me (spec 2026-12-22 player home, Part 2 and what follows it): one panel, opened from the header and from the
// Settings tab. What the server decides is usecases/__tests__/player-profile.test.ts's; this is what the player is shown and sends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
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

const DICTS = { en, es, fr, nl } as unknown as Record<Locale, Dict>;
const NEVER_ON = { blocked: null, needs_dob: false, on: false, slug: null, name: null, suggested_name: "Ada Player" } as const;
const ON = { blocked: null, needs_dob: false, on: true, slug: "ada-player", name: "Ada Player", suggested_name: null } as const;

type Person = Parameters<typeof ProfileShareProvider>[0]["persons"][number];
const person = (over: Partial<Person> & { id: string }): Person => ({
  full_name: "Ada P.", org_id: "org-a", org_name: "Riverside", lane: "player", consent: { public_name: true }, consent_locked: false,
  hasPhotoFeature: true, photo: null, ...over,
});

interface Sent { url: string; method: string; body: unknown }
let sent: Sent[] = [];
/** Each request in turn gets the next answer; the last one stays. */
function answer(...answers: { status?: number; data?: unknown; code?: string; message?: string }[]) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined });
    const a = answers.length > 1 ? answers.shift()! : answers[0]!;
    const ok = (a.status ?? 200) < 400;
    return new Response(JSON.stringify(ok ? { ok, data: a.data } : { ok, error: { code: a.code, message: a.message ?? "server words" } }), { status: a.status ?? 200 });
  }));
}

/** The dialog's body and its footer, and the switches in them drawn out. */
const whole = (node: ReactNode): ReactElement[] =>
  walk(node).flatMap((el) => [
    el,
    ...walk((propsOf(el).footer as ReactNode) ?? null),
    ...(el.type === slimSwitch ? walk(slimSwitch(propsOf(el) as unknown as SlimSwitchProps)) : []),
  ]);

function mountPanel(over: Partial<ProfileSharePanelProps> = {}, options: { clientMount?: boolean } = {}) {
  const onLocked = vi.fn();
  const consents: Consents = { of: (p) => p.consent, errors: {}, set: vi.fn() };
  let props: ProfileSharePanelProps = {
    profile: NEVER_ON, persons: [person({ id: "p1" })], consents, readOnly: false, onClose: () => undefined, onLocked,
    onProfile: (profile) => { props = { ...props, profile }; panel.rerender(props); },
    ...over,
  };
  const panel = renderIsland(ProfileSharePanel, props, whole, options);
  const find = (testId: string) => panel.tree().find((e) => propsOf(e)["data-testid"] === testId);
  const get = (testId: string) => {
    const el = find(testId);
    if (!el) throw new Error(`no ${testId} in the panel: ${panel.tree().map((e) => propsOf(e)["data-testid"]).filter(Boolean).join(", ")}`);
    return el;
  };
  return {
    find, get, onLocked, consents,
    words: () => [textOf(panel.tree()[0]), ...panel.tree().slice(0, 1).map((e) => textOf(propsOf(e).footer as ReactNode))].join(" ").replace(/\s+/g, " "),
    type: (testId: string, value: string) => (propsOf(get(testId)).onChange as (e: unknown) => void)({ target: { value } }),
    press: (testId: string) => (propsOf(get(testId)).onClick as () => void)(),
    /** Enter in a field, or the button that belongs to the form. */
    submit: () => (propsOf(get("me-share-form")).onSubmit as (e: unknown) => void)({ preventDefault: () => undefined }),
    settled: () => vi.waitFor(() => expect(propsOf(get("me-share-form"))["aria-busy"]).toBe(false)),
  };
}

beforeEach(() => {
  sent = [];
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
    const { header, row } = parts(render({ ...ON, on: false, blocked: "under_16" }));
    expect(header).toBe(false);
    expect(row).toContain(en["me.share.locked"]);
    expect(row).not.toContain("<button");
  });

  it("no player record: nothing at all", () => {
    expect(parts(render({ ...NEVER_ON, blocked: "no_player_record" }))).toEqual({ header: false, row: "" });
  });
});

it("the header and the settings open the one panel, which closes", () => {
  const island = renderIsland(ProfileShareProvider, { profile: NEVER_ON, persons: [person({ id: "p1" })], readOnly: false, children: null });
  const open = () => island.tree().map((e) => propsOf(e).value as { open?: (e: unknown) => void } | undefined).find((v) => v?.open)!.open!;
  const panel = () => island.tree().find((e) => e.type === ProfileSharePanel);
  expect(panel()).toBeUndefined();
  const button = { focus: vi.fn() };
  open()({ currentTarget: button });
  expect(panel()).toBeDefined();
  // Safari does not focus a pressed button, and the dialog hands focus back to what had it.
  expect(button.focus).toHaveBeenCalled();
  (propsOf(panel()!).onClose as () => void)();
  expect(panel()).toBeUndefined();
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
    expect(sent).toEqual([{ url: "/api/v1/me/player-profile", method: "PUT", body: { name: "Ada Lovelace" } }]);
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
    const panel = mountPanel({ profile: { ...ON, on: false } });
    panel.type("me-share-name", "Somebody Else");
    expect(panel.words()).toContain("/p/ada-player");
    expect(panel.words()).not.toContain("somebody-else");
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
  const NEEDED = { ...NEVER_ON, needs_dob: true } as const;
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
    expect(sent.map((s) => s.body)).toEqual([{ name: "Ada Player", dob: born(16) }]);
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
    expect(sent.map((s) => s.body)).toEqual([{ name: "Ada Player", dob: born(30) }]);
  });

  it("confirmed under 16: the date is sent, the panel says who decides now, and the page behind it is read again", async () => {
    answer({ status: 403, code: "CONSENT_LOCKED" });
    const panel = mountPanel({ profile: NEEDED });
    panel.type("me-share-dob", born(15));
    panel.submit();
    panel.press("me-share-dob-save");
    await vi.waitFor(() => expect(panel.words()).toContain(en["me.share.locked"]));
    expect(sent.map((s) => s.body)).toEqual([{ name: "Ada Player", dob: born(15) }]);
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
    answer({ data: { ...ON, on: false } });
    const panel = mountPanel({ profile: ON });
    panel.press("me-share-switch");
    await panel.settled();
    expect(sent).toEqual([{ url: "/api/v1/me/player-profile", method: "DELETE", body: undefined }]);
    expect(panel.words()).toContain(en["me.share.off"]);
    expect(panel.find("me-share-copy")).toBeUndefined();
  });

  it("copies the link, and says when the browser would not", async () => {
    vi.stubGlobal("window", { location: { origin: "https://site.test" } });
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
    const consents: Consents = { of: (p) => p.consent, errors: { p3: "server words" }, set: vi.fn() };
    const panel = mountPanel({ persons, consents });
    expect(panel.words()).toMatch(new RegExp(`Hillside.*${en["me.share.error.failed"]}`));
    expect(panel.words()).not.toMatch(new RegExp(`Riverside.*${en["me.share.error.failed"]}.*Hillside`));
  });

  it("is the same switch as the one in the settings: changed in one, it is changed in the other", async () => {
    answer({ data: {} });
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
  for (const profile of [ON, NEVER_ON, { ...NEVER_ON, needs_dob: true } as const]) {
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
    for (const profile of [{ ...NEVER_ON, needs_dob: true } as const, ON]) {
      const html = renderToStaticMarkup(
        <DictProvider dict={DICTS[locale]} locale={locale}>
          <ProfileSharePanel profile={profile} persons={[person({ id: "p1", consent: {} })]} consents={{ of: (p) => p.consent, errors: {}, set: () => undefined }}
            readOnly={false} onProfile={() => undefined} onLocked={() => undefined} onClose={() => undefined} />
        </DictProvider>,
      );
      expect(html.replaceAll("&#x27;", "'"), locale).toContain(DICTS[locale]["me.share.clubs.nowhere"] as string);
      // A key with no words shows as itself: in the text, or as an attribute's whole value.
      expect(html, locale).not.toMatch(/\{\w+\}|me\.share\.|="[a-z]+(\.\w+)+"/);
      read++;
    }
  }
  expect(read).toBe(8);
});
