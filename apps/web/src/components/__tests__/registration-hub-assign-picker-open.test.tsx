// The assign sheet's targets read (ESLint L3). It used to be `if (open) void
// load()` in an effect watching `open`; opening is a click, so the click now
// starts the read. The sequence a user walks, with the request counted at each
// step: mounted (no read), open (one read, loading shown, then the teams),
// close, open again (a fresh read — fill numbers move between opens), and a
// refused assign (re-reads, list stays). Expected names are the fixtures'.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const h = vi.hoisted(() => ({ reads: 0, refuse: false, refusal: null as Error | null, noTeams: false }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiV1: vi.fn(async (url: string, options?: { method?: string }) => {
    if (url.endsWith("/assign-targets") && options === undefined) {
      h.reads += 1;
      if (h.noTeams) return { division_id: "d1", division_category: null, targets: [] };
      return {
        division_id: "d1",
        division_category: null,
        targets: [
          {
            registration_id: "t1",
            display_name: "ZqTeamOne",
            roster_count: 1,
            roster_cap: 4,
            is_full: false,
            genders: [null],
          },
        ],
      };
    }
    if (url.endsWith("/assign") && options?.method === "POST") {
      if (h.refusal) throw h.refusal;
      if (h.refuse) throw new Error("ZqRefused: that team just filled up");
      return {};
    }
    if (url.endsWith("/pool-candidates") && !options?.method) {
      return { division_id: "d1", division_name: "Open", division_category: null, roster_cap: 4, candidates: [] };
    }
    throw new Error(`no double for ${options?.method ?? "GET"} ${url}`);
  }),
}));

import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { ApiV1Error } from "@/lib/client-v1";
import en from "@/dictionaries/en/ui.json";
import { t } from "@/lib/i18n-runtime";
import { RegistrationHubAssignPicker } from "../registration-hub-assign-picker";
import { RegistrationHubCreateTeamDialog } from "../registration-hub-create-team-dialog";

async function flush() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

const PROPS = {
  registrationId: "r1",
  registrantName: "Zq Person",
  registrantGender: null,
  currentTeamId: null,
  currentTeamName: null,
  divisionName: "Open",
  divisionId: "d1",
};

beforeEach(() => {
  h.reads = 0;
  h.refuse = false;
  h.refusal = null;
  h.noTeams = false;
  // The open sheet's Esc listener lives on `document`.
  vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {} });
});

const byAction = (tree: ReactElement[], action: string) =>
  tree.find((el) => propsOf(el)["data-registration-hub-assign-action"] === action);
const target = (tree: ReactElement[], id: string) =>
  tree.find((el) => propsOf(el)["data-registration-hub-assign-target"] === id);
const tap = (el: ReactElement | undefined, what: string) => {
  expect(el, `${what} rendered`).toBeDefined();
  (propsOf(el!).onClick as (e?: unknown) => void)({ stopPropagation: () => {} });
};
const backdrop = (tree: ReactElement[]) =>
  tree.find((el) => typeof propsOf(el).className === "string" && (propsOf(el).className as string).includes("fixed inset-x-0"));

describe("assign sheet — the targets are read when it is opened", () => {
  it("no read while closed; open reads once and lists the teams; close + reopen reads again", async () => {
    const island = renderIsland(RegistrationHubAssignPicker, PROPS);
    await flush();
    expect(h.reads, "mounted closed — nothing read").toBe(0);

    tap(byAction(island.tree(), "open"), "the open button");
    expect(island.text(), "loading shown at once").toMatch(/load/i);
    await flush();
    expect(h.reads).toBe(1);
    expect(target(island.tree(), "t1")).toBeDefined();
    expect(island.text()).toContain("ZqTeamOne");

    tap(backdrop(island.tree()), "the backdrop");
    expect(target(island.tree(), "t1"), "closed").toBeUndefined();
    await flush();
    expect(h.reads, "closing reads nothing").toBe(1);

    tap(byAction(island.tree(), "open"), "the open button");
    await flush();
    expect(h.reads, "a second open re-reads").toBe(2);
    expect(island.text()).toContain("ZqTeamOne");
  });

  it("a refused assign re-reads and keeps the list on screen", async () => {
    h.refuse = true;
    const island = renderIsland(RegistrationHubAssignPicker, PROPS);
    tap(byAction(island.tree(), "open"), "the open button");
    await flush();
    tap(target(island.tree(), "t1"), "the team row");
    await flush();
    expect(h.reads).toBe(2);
    expect(island.text()).toContain("ZqRefused");
    expect(target(island.tree(), "t1")).toBeDefined();
  });

  it("T15 fix round 2: a running americano's refusal is said from its code (the dictionary's sentence), never the server's English", async () => {
    h.refusal = new ApiV1Error("SERVER ENGLISH", 422, "AMERICANO_ROSTER_LOCKED", { entrant_id: "e1" });
    const island = renderIsland(RegistrationHubAssignPicker, PROPS);
    tap(byAction(island.tree(), "open"), "the open button");
    await flush();
    tap(target(island.tree(), "t1"), "the team row");
    await flush();
    expect(island.text()).toContain(en["americano.err.AMERICANO_ROSTER_LOCKED"]);
    expect(island.text()).not.toContain("SERVER ENGLISH");
  });

  it("offers Create new team inside the Assign sheet and switches to the create-team dialog", async () => {
    const island = renderIsland(RegistrationHubAssignPicker, PROPS);
    tap(byAction(island.tree(), "open"), "the open button");
    await flush();
    expect(island.text()).toContain(en["reg.hub.registrants.createTeam.fromAssignCta"]);
    expect(walk(island.tree()).find((el) => el.type === RegistrationHubCreateTeamDialog)).toBeUndefined();

    tap(byAction(island.tree(), "create-team"), "the create-team trigger");
    await flush();
    expect(target(island.tree(), "t1")).toBeUndefined();
    const modal = walk(island.tree()).find((el) => el.type === RegistrationHubCreateTeamDialog);
    expect(modal).toBeDefined();
    expect(propsOf(modal!).divisionId).toBe("d1");
    expect(propsOf(modal!).preselectedId).toBe("r1");
  });

  it("with no team registered yet, still offers a way to place the player", async () => {
    h.noTeams = true;
    const island = renderIsland(RegistrationHubAssignPicker, PROPS);
    tap(byAction(island.tree(), "open"), "the open button");
    await flush();
    expect(island.text()).toContain(en["reg.hub.registrants.assign.empty"]);
    expect(byAction(island.tree(), "create-team")).toBeDefined();
  });

  it("hands focus to the row's button before the dialog opens, and never pulls it back out from under the dialog", async () => {
    // The dialog's Modal restores focus to whatever held it as it first rendered, then moves focus inside itself. A restore
    // by this sheet AFTER that would drop the keyboard behind the open dialog.
    const island = renderIsland(RegistrationHubAssignPicker, PROPS);
    const dialogMounted = () => walk(island.tree()).some((el) => el.type === RegistrationHubCreateTeamDialog);
    const focusedWithDialogOpen: boolean[] = [];
    const opener = byAction(island.tree(), "open")!;
    (propsOf(opener).ref as { current: unknown }).current = { focus: () => focusedWithDialogOpen.push(dialogMounted()) };

    tap(opener, "the open button");
    await flush();
    tap(backdrop(island.tree()), "the backdrop");
    expect(focusedWithDialogOpen, "closing the sheet alone returns focus").toEqual([false]);

    focusedWithDialogOpen.length = 0;
    tap(byAction(island.tree(), "open"), "the open button");
    await flush();
    // Batched, as React batches everything one click sets: the sheet closing and the dialog mounting land in ONE render.
    island.batch(() => tap(byAction(island.tree(), "create-team"), "the create-team trigger"));
    await flush();
    expect(dialogMounted()).toBe(true);
    expect(focusedWithDialogOpen).toEqual([false]);
  });

  it("reports a team created from here by its name and head-count, not as an assignment of this player", async () => {
    const island = renderIsland(RegistrationHubAssignPicker, PROPS);
    tap(byAction(island.tree(), "open"), "the open button");
    await flush();
    tap(byAction(island.tree(), "create-team"), "the create-team trigger");
    const dialog = walk(island.tree()).find((el) => el.type === RegistrationHubCreateTeamDialog)!;
    (propsOf(dialog).onCreated as (r: unknown) => void)({ display_name: "ZqNewTeam", assigned_count: 3 });
    expect(island.text()).toContain(t(en, "reg.hub.registrants.createTeam.created.other", { team: "ZqNewTeam", count: 3 }));
  });
});
