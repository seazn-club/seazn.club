// What can be done to the ticked officials: set their roles, invite them, and what the organiser is told afterwards. Driven without a DOM;
// apiV1 is the stand-in. Sport: not applicable, an official belongs to no sport.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";

const api = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { OfficialsBulkActions } from "@/components/v2/officials-bulk-actions";
import { RoleChips } from "@/components/v2/officials-shared";
import en from "@/dictionaries/en/ui.json";

const dict = en as Record<string, string>;
const PEOPLE = [["o-1", "Ana Ruiz"], ["o-2", "Ben Cole"], ["o-3", "Cat Diaz"], ["o-4", "Dev Shah"]].map(([id, name]) => ({ id: id!, name: name! }));

function mount({ ticked = PEOPLE.slice(0, 2), multi = true } = {}) {
  const onClear = vi.fn();
  const props = { orgId: "org-1", view: "?role=referee", ticked, roles: ["referee", "judge"], rolesMultiAllowed: multi, viewerPlan: "pro" as const, onClear };
  const island = renderIsland(OfficialsBulkActions, props);
  const all = () => island.tree().map((el) => ({ el, props: propsOf(el), text: textOf(el) }));
  const button = (name: string) => all().find(({ el, text }) => el.type === "button" && text.trim() === name);
  const modal = () => all().find(({ el }) => el.type === Modal);
  return {
    onClear,
    /** What the list hands over next. */
    now: (next: Partial<typeof props>) => island.rerender({ ...props, ...next }),
    button,
    press: (name: string) => (button(name)!.props.onClick as () => unknown)(),
    /** The dialog's title and its words; null when none is open. */
    dialog: () => (modal() ? { title: modal()!.props.title, says: `${modal()!.text} ${textOf(modal()!.props.footer as never)}` } : null),
    /** Escape, X and a tap outside are the modal's one `onClose`. */
    close: () => (modal()!.props.onClose as () => void)(),
    /** A button of the dialog's footer. */
    foot: (name: string) => {
      const inFooter = renderIsland(() => modal()!.props.footer as never, {}).tree().map((el) => ({ el, props: propsOf(el), text: textOf(el) }));
      return inFooter.find(({ el, text }) => el.type === "button" && text.trim() === name)!.props;
    },
    mode: (value: string) => (all().find(({ props }) => props.type === "radio" && props.value === value)?.props.onChange as (() => void) | undefined)?.(),
    modes: () => all().filter(({ props }) => props.type === "radio").map(({ props }) => [props.value, props.checked]),
    role: (key: string) => (all().find(({ el }) => el.type === RoleChips)!.props.onToggle as (role: string) => void)(key),
    says: () => all().find(({ props }) => props["data-testid"] === "officials-bulk")?.text ?? null,
  };
}

beforeEach(() => {
  router.refresh.mockReset();
  api.mockReset().mockResolvedValue({ updated: 2 });
});

describe("the bar", () => {
  it("is there while somebody is ticked, says how many, and lets go of them", () => {
    expect(mount({ ticked: [] }).says()).toBeNull();
    const bar = mount();
    expect(bar.says()).toContain("2 selected");
    bar.press(dict["officials.bulk.clear"]!);
    expect(bar.onClear).toHaveBeenCalledTimes(1);
  });
});

describe("Set roles", () => {
  it("opens on adding, says what replacing takes away before it is saved, and saves what was chosen", async () => {
    const bar = mount();
    bar.press("Set roles");
    expect(bar.dialog()!.title).toBe("Set roles for 2 officials");
    expect(bar.modes()).toEqual([["add", true], ["replace", false]]);
    expect(bar.dialog()!.says).toContain("Takes away every role they have now");
    expect(bar.foot("Add roles").disabled, "no role chosen yet").toBe(true);
    bar.role("judge");
    bar.role("referee");
    bar.role("referee"); // and let go of again
    bar.mode("replace");
    await (bar.foot("Replace roles").onClick as () => Promise<void>)();
    expect(api.mock.calls).toEqual([
      ["/api/v1/orgs/org-1/officials/roles", { method: "POST", json: { official_ids: ["o-1", "o-2"], role_keys: ["judge"], mode: "replace" } }],
    ]);
    expect([bar.dialog(), router.refresh.mock.calls.length]).toEqual([null, 1]);
    expect(bar.says()).toContain("Roles saved for 2 officials.");
  });

  it("what was saved is said while the same view is on screen, even when the officials left it, and not on another", async () => {
    const bar = mount();
    bar.press("Set roles");
    bar.role("judge");
    await (bar.foot("Add roles").onClick as () => Promise<void>)();
    bar.now({ ticked: [] });
    expect(bar.says(), "their new role took them off this list").toBe("Roles saved for 2 officials.");
    bar.now({ ticked: [], view: "?page=2" });
    expect(bar.says()).toBeNull();
    bar.now({ ticked: [] });
    expect(bar.says(), "nor on the way back").toBeNull();
  });

  it("a refusal stays in the dialog, with the server's words, and nothing is reported as saved", async () => {
    api.mockRejectedValueOnce(new Error("official not found"));
    const bar = mount();
    bar.press("Set roles");
    bar.role("judge");
    await (bar.foot("Add roles").onClick as () => Promise<void>)();
    expect(bar.dialog()!.says).toContain("official not found");
    expect(bar.says()).not.toContain("Roles saved");
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("stays while the roles are being saved, so that a refusal can be read in it", async () => {
    let refuse!: (e: Error) => void;
    api.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
    const bar = mount();
    bar.press("Set roles");
    bar.role("judge");
    const saving = (bar.foot("Add roles").onClick as () => Promise<void>)();
    bar.close();
    expect(bar.dialog()).not.toBeNull();
    expect(bar.foot("Cancel").disabled).toBe(true);
    refuse(new Error("official not found"));
    await saving;
    expect(bar.dialog()!.says).toContain("official not found");
    bar.close();
    expect(bar.dialog(), "nothing is on its way now").toBeNull();
  });

  it("where several roles are switched off, it only replaces, with one role", async () => {
    const bar = mount({ multi: false });
    bar.press("Set roles");
    expect(bar.modes()).toEqual([["replace", true]]);
    bar.role("judge");
    bar.role("referee");
    await (bar.foot("Replace roles").onClick as () => Promise<void>)();
    expect(api.mock.lastCall![1].json).toMatchObject({ role_keys: ["referee"], mode: "replace" });
  });
});

describe("Invite", () => {
  it("invites the ticked ones, and says by name who was left out and why", async () => {
    api.mockResolvedValueOnce({ sent: ["o-1"], skipped: [{ id: "o-2", reason: "no_email" }, { id: "o-3", reason: "linked" }], failed: ["o-4"] });
    const bar = mount({ ticked: PEOPLE });
    await bar.press("Invite 4");
    expect(api.mock.calls).toEqual([["/api/v1/orgs/org-1/officials/invites", { method: "POST", json: { official_ids: ["o-1", "o-2", "o-3", "o-4"] } }]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    const { title, says } = bar.dialog()!;
    expect(title).toBe("Invites");
    expect(says).toContain("1 official was invited. If the email does not get through at once, it is tried again");
    for (const [heading, name] of [["Skipped: no email saved", "Ben Cole"], ["Skipped: already have a login", "Cat Diaz"], ["The email did not go out", "Dev Shah"]])
      expect(says).toMatch(new RegExp(`${heading}\\s*${name}`));
    // Their row has the button, and not the menu item, once the invite is taken back.
    expect(says).toMatch(/Dev Shah\s*Choose Invite on their row/);
    expect(says, "nobody was skipped for that").not.toContain("Skipped: already invited");
    expect(says, "whoever was invited is counted, not listed").not.toContain("Ana Ruiz");
  });

  it("says so when nobody was invited", async () => {
    api.mockResolvedValueOnce({ sent: [], skipped: [{ id: "o-1", reason: "pending" }, { id: "o-2", reason: "pending" }], failed: [] });
    const bar = mount();
    await bar.press("Invite 2");
    expect(bar.dialog()!.says).toMatch(/Nobody was invited\.[\s\S]*Skipped: already invited\s*Ana Ruiz, Ben Cole/);
  });

  it("50 at a time: with 51 ticked it is switched off and says why, and roles can still be set", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `o-${i}`, name: `Official ${i}` }));
    const over = mount({ ticked: many(51) });
    expect([over.button("Invite 51")!.props.disabled, over.button("Set roles")!.props.disabled]).toEqual([true, false]);
    expect(over.says()).toContain("Up to 50 can be invited at a time.");
    const full = mount({ ticked: many(50) });
    expect([full.button("Invite 50")!.props.disabled, full.says()!.includes("Up to 50")]).toEqual([false, false]);
  });
});
