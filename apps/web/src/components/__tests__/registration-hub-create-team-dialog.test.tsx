// The dialog that groups pooled solo sign-ups into a new team. Driven through its
// own handlers with only the network doubled; expected sentences come from the
// dictionary, expected ids from the fixtures.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";

const h = vi.hoisted(() => ({
  reads: 0,
  posted: [] as Array<{ url: string; json: unknown }>,
  /** Thrown by create-team. An over-capacity one is let through once the body confirms it, as the server does. */
  refusal: null as null | { status: number; code: string; extra?: Record<string, unknown> },
  /** When set, create-team waits on it - the request is "in flight". */
  hold: null as null | Promise<void>,
  /** The pool as the server would answer it AFTER a refusal. */
  poolAfterRefusal: null as null | string[],
  candidates: [] as Array<{
    registration_id: string;
    display_name: string;
    gender: "m" | "f" | "x" | null;
    status: string;
    created_at: string;
  }>,
  rosterCap: 2 as number | null,
  category: null as string | null,
}));

const person = (registration_id: string, display_name: string, gender: "m" | "f" | "x" | null) => ({
  registration_id,
  display_name,
  gender,
  status: "confirmed",
  created_at: "2026-10-01T10:00:00.000Z",
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
// The step a plan-limit refusal points at is the competition layout's answer, which this harness never mounts: each case says it
// (`useLimitStep` itself is proved against the real provider in competition-pass-provider.test.tsx).
const limitStepMock = vi.hoisted(() => ({ value: "upgrade" as "upgrade" | "pass" | "contact" }));
vi.mock("@/components/competition-pass-provider", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useLimitStep: () => limitStepMock.value,
}));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
    if (url.endsWith("/pool-candidates") && !options?.method) {
      h.reads += 1;
      return {
        division_id: "div-1",
        division_name: "Premier League",
        division_category: h.category,
        roster_cap: h.rosterCap,
        candidates: h.candidates,
      };
    }
    if (url.endsWith("/create-team") && options?.method === "POST") {
      h.posted.push({ url, json: options.json });
      if (h.hold) await h.hold;
      const body = options.json as { confirm_over_capacity?: boolean };
      if (h.refusal && !(h.refusal.code === "PROMOTE_OVER_CAPACITY" && body.confirm_over_capacity)) {
        if (h.poolAfterRefusal) h.candidates = h.candidates.filter((c) => h.poolAfterRefusal!.includes(c.registration_id));
        const { ApiV1Error } = await import("@/lib/client-v1");
        throw new ApiV1Error("SERVER ENGLISH", h.refusal.status, h.refusal.code, h.refusal.extra);
      }
      return {
        registration_id: "team-reg-1",
        entrant_id: "ent-1",
        display_name: "Pool United",
        assigned_count: 2,
        roster_count: 2,
        roster_cap: h.rosterCap,
        player_ids: ["p1", "p2"],
      };
    }
    throw new Error(`Unexpected apiV1 call: ${options?.method ?? "GET"} ${url}`);
  }),
}));

import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import en from "@/dictionaries/en/ui.json";
import { t } from "@/lib/i18n-runtime";
import {
  RegistrationHubCreateTeamDialog,
  RegistrationHubCreateTeamTrigger,
  mixedSelectionBlocks,
} from "../registration-hub-create-team-dialog";

async function flush() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** The actions live in the Modal's `footer` prop, which a children-only walk never reaches. */
const expand = (node: ReactNode): ReactElement[] =>
  walk(node).flatMap((el) => (el.type === Modal ? [el, ...walk(propsOf(el).footer as ReactNode)] : [el]));

function open(over: { preselectedId?: string } = {}) {
  const onClose = vi.fn();
  const onCreated = vi.fn();
  const island = renderIsland(
    RegistrationHubCreateTeamDialog,
    { divisionId: "div-1", divisionName: "Premier League", onClose, onCreated, ...over },
    expand,
  );
  const find = (attr: string, value?: string) =>
    island.tree().find((el) => (value === undefined ? propsOf(el)[attr] !== undefined : propsOf(el)[attr] === value));
  const modal = () => island.tree().find((el) => el.type === Modal)!;
  const submit = () => find("data-registration-hub-create-team-action", "submit")!;
  return {
    island,
    onClose,
    onCreated,
    find,
    modal,
    submit,
    footerText: () => textOf(propsOf(modal()).footer as ReactNode),
    ticked: () =>
      island
        .tree()
        .filter((el) => propsOf(el)["data-registration-hub-create-team-candidate"] !== undefined && propsOf(el).checked)
        .map((el) => propsOf(el)["data-registration-hub-create-team-candidate"]),
    tick: (id: string) => (propsOf(find("data-registration-hub-create-team-candidate", id)!).onChange as () => void)(),
    name: (value: string) =>
      (propsOf(find("data-registration-hub-create-team-name")!).onChange as (e: unknown) => void)({ target: { value } }),
    send: () => (propsOf(submit()).onClick as () => void)(),
  };
}

beforeEach(() => {
  limitStepMock.value = "upgrade";
  h.reads = 0;
  h.posted = [];
  h.refusal = null;
  h.hold = null;
  h.poolAfterRefusal = null;
  h.rosterCap = 2;
  h.category = null;
  h.candidates = [person("s1", "Alice Pool", "f"), person("s2", "Bob Pool", "m"), person("s3", "Charlie Pool", "m")];
});

describe("mixedSelectionBlocks", () => {
  it("blocks only a full mixed-division selection of one gender", () => {
    const males = [person("1", "A", "m"), person("2", "B", "m")];
    expect(mixedSelectionBlocks("mixed", 2, males)).toBe(true);
    expect(mixedSelectionBlocks("mixed", 4, males)).toBe(false);
    expect(mixedSelectionBlocks("open", 2, males)).toBe(false);
    expect(mixedSelectionBlocks("mixed", 2, [males[0]!, person("3", "C", "f")])).toBe(false);
  });
});

describe("create-team dialog: the house modal", () => {
  it("is the shared Modal, titled and closable in the dictionary's words, with its two actions in the footer", async () => {
    const d = open();
    await flush();
    expect(propsOf(d.modal())).toMatchObject({
      title: en["reg.hub.registrants.createTeam.title"],
      closeLabel: en["reg.hub.registrants.createTeam.close"],
      closeSize: "lg",
    });
    expect(d.footerText()).toContain(en["reg.hub.registrants.assign.cancel"]);
    expect(d.footerText()).toContain(en["reg.hub.registrants.createTeam.submit"]);
  });

  it("ignores close and cancel while the create is in flight, and closes once it lands", async () => {
    let land!: () => void;
    h.hold = new Promise<void>((resolve) => (land = resolve));
    const d = open();
    await flush();
    d.name("Pool United");
    d.send();
    await flush();
    expect(h.posted).toHaveLength(1);

    (propsOf(d.modal()).onClose as () => void)();
    expect(d.onClose).not.toHaveBeenCalled();
    expect(propsOf(d.find("data-registration-hub-create-team-action", "cancel")!).disabled).toBe(true);
    expect(propsOf(d.submit()).disabled).toBe(true);

    land();
    await flush();
    expect(d.onCreated).toHaveBeenCalledTimes(1);
    expect(d.onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on the Modal's close when nothing is in flight", async () => {
    const d = open();
    await flush();
    (propsOf(d.modal()).onClose as () => void)();
    expect(d.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("create-team dialog: choosing players", () => {
  it("opened from the pool banner, ticks up to the roster cap and sends exactly those", async () => {
    const d = open();
    await flush();
    expect(h.reads).toBe(1);
    expect(d.island.text()).toContain("2 of 2 max selected");
    expect(d.ticked()).toEqual(["s1", "s2"]);
    expect(propsOf(d.submit()).disabled, "no name yet").toBe(true);

    d.name("  Pool United  ");
    d.send();
    await flush();
    expect(h.posted).toEqual([
      { url: "/api/v1/divisions/div-1/registrations/create-team", json: { display_name: "Pool United", registration_ids: ["s1", "s2"] } },
    ]);
    expect(d.onCreated).toHaveBeenCalledTimes(1);
    expect(d.onClose).toHaveBeenCalledTimes(1);
  });

  it("opened from a player's row, ticks that player only", async () => {
    const d = open({ preselectedId: "s2" });
    await flush();
    expect(d.ticked()).toEqual(["s2"]);
  });

  it("opened from a player who has since left the pool, ticks nobody in their place", async () => {
    const d = open({ preselectedId: "gone" });
    await flush();
    expect(d.ticked()).toEqual([]);
    d.name("Nobody FC");
    expect(propsOf(d.submit()).disabled).toBe(true);
  });

  it("names each player's gender in words", async () => {
    const d = open();
    await flush();
    expect(d.island.text()).toContain(en["register.who.gender.f"]);
    expect(d.island.text()).toContain(en["register.who.gender.m"]);
  });

  it("blocks a selection over the roster cap before it is sent", async () => {
    const d = open();
    await flush();
    d.name("Too Many");
    d.tick("s3");
    expect(d.island.text()).toContain(t(en, "reg.hub.registrants.createTeam.overRosterCap", { cap: 2, count: 3 }));
    expect(propsOf(d.submit()).disabled).toBe(true);
    d.tick("s3");
    expect(propsOf(d.submit()).disabled).toBe(false);
  });

  it("warns and blocks a full one-gender team in a mixed division, and lets one of each through", async () => {
    h.category = "mixed";
    const d = open({ preselectedId: "s2" });
    await flush();
    d.name("Mixed Pair");
    d.tick("s3");
    expect(d.island.text()).toContain(en["reg.hub.registrants.createTeam.mixedWarning"]);
    expect(propsOf(d.submit()).disabled).toBe(true);

    d.tick("s3");
    d.tick("s1");
    expect(d.island.text()).not.toContain(en["reg.hub.registrants.createTeam.mixedWarning"]);
    expect(propsOf(d.submit()).disabled).toBe(false);
  });
});

describe("create-team dialog: refusals", () => {
  it("keeps the organiser's own ticks when the server refuses, dropping only players who have left the pool", async () => {
    h.refusal = { status: 409, code: "CONFLICT" };
    h.poolAfterRefusal = ["s1", "s2"];
    const d = open();
    await flush();
    d.tick("s1");
    d.tick("s3");
    expect(d.ticked()).toEqual(["s2", "s3"]);
    d.name("Kept Ticks");
    d.send();
    await flush();
    expect(h.reads, "the pool is re-read").toBe(2);
    expect(d.ticked(), "s3 left; s1 was unticked and stays unticked").toEqual(["s2"]);
    expect(d.island.text()).toContain("SERVER ENGLISH");
  });

  it("says over-capacity in the dictionary's words and creates only on the second, confirming press", async () => {
    h.refusal = { status: 409, code: "PROMOTE_OVER_CAPACITY", extra: { capacity: 8, taken: 8 } };
    const d = open();
    await flush();
    d.name("Overflow Squad");
    d.send();
    await flush();
    expect(d.island.text()).toContain(t(en, "reg.hub.registrants.createTeam.overCapacity.other", { taken: 8, capacity: 8 }));
    expect(d.island.text()).not.toContain("SERVER ENGLISH");
    expect(d.footerText()).toContain(en["reg.hub.registrants.createTeam.confirmOverCapacity"]);
    expect(d.onCreated).not.toHaveBeenCalled();

    d.send();
    await flush();
    expect(h.posted[0]!.json).not.toHaveProperty("confirm_over_capacity");
    expect(h.posted[1]!.json).toMatchObject({ confirm_over_capacity: true });
    expect(d.onCreated).toHaveBeenCalledTimes(1);
  });

  it("asks again if the selection changes after an over-capacity answer", async () => {
    h.refusal = { status: 409, code: "PROMOTE_OVER_CAPACITY", extra: { capacity: 1, taken: 1 } };
    const d = open();
    await flush();
    d.name("Changed Mind");
    d.send();
    await flush();
    expect(d.island.text()).toContain(en["reg.hub.registrants.createTeam.overCapacity.one"]);
    d.tick("s2");
    expect(d.footerText()).not.toContain(en["reg.hub.registrants.createTeam.confirmOverCapacity"]);
    d.send();
    await flush();
    expect(h.posted[1]!.json).not.toHaveProperty("confirm_over_capacity");
  });

  it.each([
    {
      code: "PROMOTE_PLAN_LIMIT",
      extra: { limit: 64, taken: 64 },
      said: t(en, "reg.hub.registrants.createTeam.planLimit.other", { limit: 64 }),
    },
    {
      code: "FORMAT_TOO_MANY_ENTRANTS",
      extra: { max: 16, entrants: 16 },
      said: t(en, "reg.hub.registrants.createTeam.formatMax", { max: 16, entrants: 16 }),
    },
    { code: "AMERICANO_ROSTER_LOCKED", extra: {}, said: en["americano.err.AMERICANO_ROSTER_LOCKED"] },
  ])("says $code from its code, never the server's English", async ({ code, extra, said }) => {
    h.refusal = { status: 409, code, extra };
    const d = open();
    await flush();
    d.name("Refused FC");
    d.send();
    await flush();
    expect(d.island.text()).toContain(said);
    expect(d.island.text()).not.toContain("SERVER ENGLISH");
  });
});

// Plan limits PR 4, D8 fix 1 (review I1): Pro holds 64, so "Raise your plan" at 64 sent a Pro organisation to a plan it already has.
describe("the plan-limit refusal names the right next step", () => {
  it("Community: the plan; Pro: the Event Pass; a held pass or nothing on sale: a conversation - and never 'raise your plan' past Community", async () => {
    const said: Record<string, string> = {};
    for (const step of ["upgrade", "pass", "contact"] as const) {
      limitStepMock.value = step;
      h.refusal = { status: 422, code: "PROMOTE_PLAN_LIMIT", extra: { limit: 64, taken: 64 } };
      const d = open();
      await flush();
      d.name("Refused FC");
      d.send();
      await flush();
      said[step] = d.island.text();
    }
    const limit = t(en, "reg.hub.registrants.createTeam.planLimit.other", { limit: 64 });
    for (const step of Object.keys(said)) expect(said[step], `${step} still says the limit`).toContain(limit);
    expect(said.upgrade).toContain(en["reg.hub.registrants.createTeam.planLimit.stepUpgrade"]);
    expect(said.pass).toContain(en["limitStep.pass"]);
    expect(said.contact).toContain(en["limitStep.contact"]);
    for (const step of ["pass", "contact"]) expect(said[step], `${step}: no plan to raise`).not.toMatch(/raise your plan/i);
    expect(Object.keys(said).length, "anti-vacuity: all three steps ran").toBe(3);
  });
});

describe("the pool banner's trigger", () => {
  it("mounts the dialog only when pressed, and reports how many were placed once it creates", async () => {
    const island = renderIsland(RegistrationHubCreateTeamTrigger, { divisionId: "div-1", divisionName: "Premier League" });
    const dialog = () => island.tree().find((el) => el.type === RegistrationHubCreateTeamDialog);
    expect(dialog()).toBeUndefined();
    expect(h.reads).toBe(0);

    const button = island.tree().find((el) => propsOf(el)["data-registration-hub-create-team-open"] === "div-1")!;
    (propsOf(button).onClick as () => void)();
    expect(propsOf(dialog()!).divisionId).toBe("div-1");

    const props = propsOf(dialog()!) as { onCreated: (r: unknown) => void; onClose: () => void };
    props.onCreated({ display_name: "Pool United", assigned_count: 1 });
    props.onClose();
    expect(island.text()).toContain(t(en, "reg.hub.registrants.createTeam.created.one", { team: "Pool United", count: 1 }));
    expect(dialog()).toBeUndefined();
  });
});
