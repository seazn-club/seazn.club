// What an editor does on an official's page: a new name, the daily limit, the days they cannot come, their login, and deleting them. And how much of a
// long list the page opens with. Sport: not applicable.
import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf, walk, type Props } from "@/components/__tests__/_hook-harness";

const api = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const confirm = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => confirm }));

import { Modal } from "@/components/modal";
import { OfficialInviteDialog, OfficialRolesDialog } from "@/components/v2/official-dialogs";
import { EditPlayerDialog } from "@/components/v2/player-page/edit-dialog";
import type { OfficialAssignment } from "@/server/usecases/officials-console";
import { OfficialActions } from "../actions";
import { FIRST_DAYS, OfficialDays } from "../days";
import { OfficialLogin } from "../login";
import { FIRST_MATCHES, OfficialMatches } from "../matches";
import { OfficialPersonActions } from "../person-actions";

const OFFICIAL = { id: "o-1", display_name: "Ana Ruiz", role_keys: ["referee"], max_per_day: 2, email: "ana@x.test" };
const LIST = "/o/riverside/directory/officials?q=ana";
/** A part of the page, and whichever dialog it has open (`inside`: drawn from the props it is given). */
function drive<P extends object>(Part: (props: P) => ReactNode, props: P, inside?: string) {
  const island = renderIsland(Part as never, props as never);
  let dialog: ReturnType<typeof renderIsland<Props>> | null = null;
  const all = (): ReactElement[] => {
    const own = island.tree();
    const el = inside === undefined ? undefined : own.find((e) => typeof e.type === "function" && e.type.name === inside);
    if (!el) dialog = null;
    else if (dialog) dialog.rerender(propsOf(el));
    else dialog = renderIsland(el.type as (props: Props) => ReactNode, propsOf(el));
    const more = dialog?.tree() ?? [];
    return [...own, ...more, ...more.filter((e) => e.type === Modal).flatMap((e) => walk(propsOf(e).footer as ReactNode))];
  };
  const button = (name: string) => all().find((e) => e.type === "button" && (textOf(e).trim() === name || propsOf(e)["aria-label"] === name));
  return {
    all,
    button,
    press: (name: string) => (propsOf(button(name)!).onClick as () => unknown)(),
    find: (type: unknown) => all().find((e) => e.type === type),
    submit: (testId: string) => (propsOf(all().find((e) => propsOf(e)["data-testid"] === testId)!).onSubmit as (e: unknown) => unknown)({ preventDefault: () => {} }),
    said: (role: "status" | "alert") => all().filter((e) => propsOf(e).role === role).map(textOf).join(""),
  };
}

beforeEach(() => {
  api.mockReset().mockResolvedValue({});
  router.refresh.mockReset();
  router.push.mockReset();
  router.replace.mockReset();
  confirm.mockReset().mockResolvedValue(true);
});

describe("the official as a whole", () => {
  const actions = (dialog = "LimitDialog") =>
    drive(OfficialActions, { official: OFFICIAL, canRename: true, rolesMultiAllowed: true, viewerPlan: "pro" as const, listHref: LIST }, dialog);
  const field = (page: ReturnType<typeof actions>) => propsOf(page.all().find((e) => e.type === "input")!);
  const type = (page: ReturnType<typeof actions>, value: string) => (field(page).onChange as (e: unknown) => void)({ target: { value } });

  it("a new name opens at the old one, is not saved empty, and is sent without the spaces around it", async () => {
    const page = actions("RenameDialog");
    page.press("Rename");
    expect(field(page)).toMatchObject({ value: "Ana Ruiz", maxLength: 200 });
    expect(textOf(page.find(Modal)!) + String(propsOf(page.find(Modal)!).title)).toContain("Rename Ana Ruiz");
    type(page, "  ");
    expect(propsOf(page.button("Save name")!).disabled).toBe(true);
    page.submit("official-rename");
    expect(api, "nor with the Enter key").not.toHaveBeenCalled();
    type(page, " Ana Maria Ruiz ");
    expect(propsOf(page.button("Save name")!).disabled).toBe(false);
    page.submit("official-rename");
    await vi.waitFor(() => expect(page.find(Modal), "saved, and closed").toBeUndefined());
    expect(api.mock.calls).toEqual([["/api/v1/officials/o-1", { method: "PATCH", json: { display_name: "Ana Maria Ruiz" } }]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("a refused name stays in its dialog, in the server's words", async () => {
    api.mockRejectedValueOnce(new Error("official not found"));
    const page = actions("RenameDialog");
    page.press("Rename");
    page.submit("official-rename");
    await vi.waitFor(() => expect(page.said("alert")).toBe("official not found"));
    expect(page.find(Modal)).toBeDefined();
  });

  it("the daily limit opens at what it is, saves a number, and an empty field as no limit", async () => {
    const page = actions();
    for (const [typed, saved] of [["3", 3], ["", null]] as const) {
      page.press("Daily limit");
      expect(propsOf(page.all().find((e) => propsOf(e).type === "number")!)).toMatchObject({ value: "2", min: 1, step: 1 });
      type(page, typed);
      page.submit("official-limit");
      await vi.waitFor(() => expect(page.find(Modal), "saved, and closed").toBeUndefined());
      expect(api.mock.lastCall).toEqual(["/api/v1/officials/o-1", { method: "PATCH", json: { max_per_day: saved } }]);
    }
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it("a refused limit stays in its dialog, in the server's words", async () => {
    api.mockRejectedValueOnce(new Error("official not found"));
    const page = actions();
    page.press("Daily limit");
    page.submit("official-limit");
    await vi.waitFor(() => expect(page.said("alert")).toBe("official not found"));
    expect(page.find(Modal)).toBeDefined();
  });

  it.each([
    ["RenameDialog", "Rename", "official-rename"],
    ["LimitDialog", "Daily limit", "official-limit"],
    ["OfficialRolesDialog", "Edit roles", null],
  ])("%s does not close while its save is on its way: a refusal is said there or nowhere", async (dialog, opener, form) => {
    let refuse!: (e: Error) => void;
    api.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
    const page = actions(dialog);
    // Escape, X and a tap outside are the modal's one `onClose`.
    const close = () => (propsOf(page.find(Modal)!).onClose as () => void)();
    page.press(opener);
    if (form) page.submit(form);
    else void page.press("Save roles");
    close();
    page.press("Cancel");
    expect(page.find(Modal), "still open").toBeDefined();
    expect(propsOf(page.button("Cancel")!).disabled).toBe(true);
    refuse(new Error("official not found"));
    await vi.waitFor(() => expect(page.said("alert")).toContain("official not found"));
    close();
    expect(page.find(Modal), "nothing is on its way now").toBeUndefined();
  });

  it("their roles are the list's own dialog", async () => {
    const page = actions();
    page.press("Edit roles");
    await (propsOf(page.find(OfficialRolesDialog)!).onSave as (roles: string[]) => Promise<void>)(["judge"]);
    expect(api.mock.calls).toEqual([["/api/v1/officials/o-1", { method: "PATCH", json: { role_keys: ["judge"] } }]]);
    expect(page.find(OfficialRolesDialog)).toBeUndefined();
  });

  it("deleting asks first, with buttons for a finger, then the list takes this page's place, and nothing can be pressed on the way", async () => {
    confirm.mockResolvedValueOnce(false);
    const page = actions();
    await page.press("Delete");
    expect(api).not.toHaveBeenCalled();
    await page.press("Delete");
    expect(api.mock.calls).toEqual([["/api/v1/officials/o-1", { method: "DELETE" }]]);
    expect(confirm.mock.lastCall![0]).toMatchObject({ tone: "danger", size: "touch", cancelLabel: "Cancel" });
    expect([router.replace.mock.calls, router.push.mock.calls, router.refresh.mock.calls], "Back does not lead here again").toEqual([[[LIST]], [], []]);
    expect(["Edit roles", "Rename", "Daily limit", "Delete"].map((name) => propsOf(page.button(name)!).disabled)).toEqual([true, true, true, true]);
  });
});

describe("the days they cannot come", () => {
  const TODAY = "2026-12-23"; // A Wednesday.
  /** A day with a match on it. */
  const CLASH = "2027-02-20";
  const days = (dates: string[], canEdit = true) =>
    drive(OfficialDays, { officialId: "o-1", days: dates.map((date) => ({ date, note: null, matches: date === CLASH ? 1 : 0 })), today: TODAY, viewerPlan: "pro" as const, canEdit });
  const field = (page: ReturnType<typeof days>) => propsOf(page.all().find((e) => propsOf(e).type === "date")!);
  const pick = (page: ReturnType<typeof days>, value: string) => (field(page).onChange as (e: unknown) => void)({ target: { value } });

  it("blocks a day from today on, says so, and is ready for the next", async () => {
    const page = days([]);
    expect([field(page).min, propsOf(page.button("Block day")!).disabled]).toEqual([TODAY, true]);
    pick(page, "2026-12-26");
    page.submit("official-block-day");
    await vi.waitFor(() => expect(page.said("status")).toBe("Sat 26 Dec is blocked."));
    expect(api.mock.calls).toEqual([["/api/v1/officials/o-1/availability", { method: "POST", json: { date: "2026-12-26" } }]]);
    expect([field(page).value, router.refresh.mock.calls.length]).toEqual(["", 1]);
  });

  it("a day that is blocked already is said to be, and not sent: it would lose its note", () => {
    const page = days(["2026-12-26"]);
    pick(page, "2026-12-26");
    page.submit("official-block-day");
    expect([page.said("status"), propsOf(page.button("Block day")!).disabled, api.mock.calls]).toEqual(["Sat 26 Dec is already blocked.", true, []]);
  });

  it("takes one day back", async () => {
    const page = days(["2026-12-26", "2026-12-27"]);
    await page.press("Remove Sun 27 Dec");
    expect(api.mock.calls).toEqual([["/api/v1/officials/o-1/availability?date=2026-12-27", { method: "DELETE" }]]);
    expect(page.said("status")).toBe("Sun 27 Dec is free again.");
  });

  it("a refusal says why, and keeps the day that was picked", async () => {
    api.mockRejectedValueOnce(new Error("no such day"));
    const page = days([]);
    pick(page, "2026-12-26");
    page.submit("official-block-day");
    await vi.waitFor(() => expect(page.said("alert")).toBe("no such day"));
    expect([field(page).value, page.said("status")]).toEqual(["2026-12-26", ""]);
  });

  it("a long list opens with its first days and shows the rest on request", () => {
    const page = days(Array.from({ length: FIRST_DAYS + 3 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`));
    const count = () => page.all().filter((e) => propsOf(e)["data-testid"] === "official-day").length;
    expect(count()).toBe(FIRST_DAYS);
    page.press(`Show all ${FIRST_DAYS + 3} days`);
    expect(count()).toBe(FIRST_DAYS + 3);
  });

  it("a day with a match on it is there from the start, however late it is", () => {
    const page = days([...Array.from({ length: FIRST_DAYS + 3 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`), CLASH]);
    const listed = page.all().filter((e) => propsOf(e)["data-testid"] === "official-day").map(textOf);
    expect([listed.length, listed.at(-1)]).toEqual([FIRST_DAYS + 1, expect.stringContaining("Sat, 20 Feb 2027")]);
  });
});

describe("the login", () => {
  const login = (over: object) =>
    drive(OfficialLogin, { official: OFFICIAL, personId: "p-1", isPlayer: false, claimed: false, invite: null, viewerPlan: "pro" as const, canEdit: true, ...over });

  it("invites at the saved email, and again while an invite is open", () => {
    for (const [invite, name] of [[null, "Invite"], [{ on: "2026-10-28", notDelivered: true }, "Invite again"]] as const) {
      const page = login({ invite });
      page.press(name);
      expect(propsOf(page.find(OfficialInviteDialog)!)).toMatchObject({ official: { id: "o-1" }, email: "ana@x.test" });
    }
  });

  it("withdraws an open invite, and unlinks a login after asking", async () => {
    await login({ invite: { on: "2026-10-28", notDelivered: false } }).press("Withdraw invite");
    expect(api.mock.lastCall).toEqual(["/api/v1/persons/p-1/claim-invites", { method: "DELETE" }]);
    confirm.mockResolvedValueOnce(false);
    const linked = login({ claimed: true });
    await linked.press("Unlink");
    expect(api).toHaveBeenCalledTimes(1);
    await linked.press("Unlink");
    expect(api.mock.lastCall).toEqual(["/api/v1/persons/p-1/unlink", { method: "POST" }]);
    const asked = { title: "Unlink Ana Ruiz's login?", tone: "danger", size: "touch", cancelLabel: "Cancel" };
    expect(confirm.mock.lastCall![0]).toMatchObject(asked);
    expect(confirm.mock.lastCall![0].body).not.toContain("player");
    await login({ claimed: true, isPlayer: true }).press("Unlink");
    expect(confirm.mock.lastCall![0]).toMatchObject({ ...asked, body: expect.stringMatching(/They no longer see their matches here.*It is their login as a player too/) });
  });

  it("an invite that did not arrive: a viewer is told, and only an editor what to do about it", () => {
    const said = (canEdit: boolean) => login({ invite: { on: "2026-10-28", notDelivered: true }, canEdit }).all().map(textOf).join(" ").replace(/\s+/g, " ");
    expect(said(true)).toContain("The invite did not arrive. Check their email and invite them again.");
    expect(said(false)).toContain("The invite did not arrive.");
    expect(said(false)).not.toContain("Check their email");
  });
});

describe("a long list of matches", () => {
  const match = (n: number): OfficialAssignment => ({
    fixtureId: `f-${n}`, title: `Match ${n}`, roles: [{ key: "referee", accepted: true }], scheduledAt: "2026-12-26T10:00:00.000Z", day: "2026-12-26",
    competitionSlug: "open", competitionName: "Open", divisionSlug: "a", divisionName: "A", onBlockedDate: false,
  });
  const matches = (n: number, clashing: number[] = []) =>
    drive(OfficialMatches, {
      orgSlug: "riverside", today: "2026-12-23", tz: "UTC",
      assignments: Array.from({ length: n }, (_, i) => ({ ...match(i), onBlockedDate: clashing.includes(i) })),
    });
  const count = (page: ReturnType<typeof matches>) => page.all().filter((e) => propsOf(e)["data-testid"] === "official-match").length;

  it("opens with the first ones and shows the rest in place, and back", () => {
    const page = matches(FIRST_MATCHES + 14);
    expect(count(page)).toBe(FIRST_MATCHES);
    page.press(`Show all ${FIRST_MATCHES + 14} matches`);
    expect(count(page)).toBe(FIRST_MATCHES + 14);
    page.press("Show fewer");
    expect(count(page)).toBe(FIRST_MATCHES);
    expect(matches(FIRST_MATCHES).all().filter((e) => e.type === "button")).toEqual([]);
  });

  it("one on a day they cannot come is there from the start, however late it is", () => {
    const page = matches(FIRST_MATCHES + 14, [2, FIRST_MATCHES + 5]);
    expect(count(page)).toBe(FIRST_MATCHES + 1);
    expect(page.all().filter((e) => propsOf(e)["data-testid"] === "official-match").map(textOf).at(-1)).toContain(`Match ${FIRST_MATCHES + 5}`);
    page.press(`Show all ${FIRST_MATCHES + 14} matches`);
    expect(count(page)).toBe(FIRST_MATCHES + 14);
  });
});

describe("the record behind them", () => {
  it("a new name in Edit details is sent to the official as well, who is listed under it", async () => {
    const person = { id: "p-1", full_name: "Ana Ruiz", dob: null, gender: null, consent: { public_name: false, public_photo: false } };
    const page = drive(OfficialPersonActions, { orgSlug: "riverside", official: { id: "o-1", display_name: "Ana R." }, person, behind: { list: "officials", state: {} } });
    page.press("Edit details");
    const { alsoNamed } = propsOf(page.find(EditPlayerDialog)!) as { alsoNamed: { name: string; differs: string; rename: (name: string) => Promise<unknown>; failed: string } };
    await alsoNamed.rename("Ana Bello");
    expect(api.mock.calls).toEqual([["/api/v1/officials/o-1", { method: "PATCH", json: { display_name: "Ana Bello" } }]]);
    expect(alsoNamed).toMatchObject({
      name: "Ana R.",
      differs: expect.stringContaining("Ana R."),
      failed: expect.stringContaining("the Officials list still has the old name"),
    });
  });
});
