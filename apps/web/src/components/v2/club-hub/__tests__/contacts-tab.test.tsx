// The club's contacts on their own tab: adding one, naming the primary one, removing one. The real component with the API and the router
// stood in for; what a viewer sees is club-page.test.tsx's. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { ContactsTab } from "../contacts-tab";

const m = vi.hoisted(() => ({ api: vi.fn(), router: { refresh: vi.fn() } }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: m.api }));
vi.mock("next/navigation", () => ({ useRouter: () => m.router }));

const SAM = { id: "k-1", role_key: "secretary", full_name: "Sam Lee", email: null, phone: null, is_primary: true };
const JO = { ...SAM, id: "k-2", role_key: "manager", full_name: "Jo Pryce", is_primary: false };

function drive(contacts: (typeof SAM)[]) {
  const island = renderIsland(ContactsTab, { club: { id: "c-1", contacts }, canEdit: true, viewerPlan: "pro" as const });
  const all = () => island.tree().map((el) => ({ el, props: propsOf(el), text: textOf(el).trim() }));
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  return {
    press: async (name: string, nth = 0) => {
      (all().filter(({ el, text }) => el.type === "button" && text === name)[nth]!.props.onClick as () => void)();
      await settle();
    },
    add: async (name: string) => {
      const field = all().find(({ el, props }) => el.type === "input" && props.required)!;
      (field.props.onChange as (e: unknown) => void)({ target: { value: name } });
      (all().find(({ el }) => el.type === "form")!.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
      await settle();
    },
    alert: () => all().find(({ props }) => props.role === "alert")?.text,
  };
}

beforeEach(() => {
  m.api.mockReset().mockResolvedValue({});
  m.router.refresh.mockReset();
});

describe("ContactsTab", () => {
  it("the first contact is the primary one, the next is not", async () => {
    for (const [contacts, is_primary] of [[[], true], [[SAM], false]] as const) {
      await drive([...contacts]).add(" Ann Lee ");
      expect(m.api.mock.lastCall).toEqual(["/api/v1/clubs/c-1/contacts", {
        method: "POST",
        json: { role_key: "secretary", full_name: "Ann Lee", email: null, phone: null, is_primary },
      }]);
    }
    expect(m.router.refresh).toHaveBeenCalledTimes(2);
  });

  it("names another one primary, removes one, and shows why a change was refused", async () => {
    const tab = drive([SAM, JO]);
    await tab.press("Make primary");
    await tab.press("Remove", 1);
    expect(m.api.mock.calls).toEqual([
      ["/api/v1/clubs/c-1/contacts/k-2", { method: "PATCH", json: { is_primary: true } }],
      ["/api/v1/clubs/c-1/contacts/k-2", { method: "DELETE" }],
    ]);
    expect(m.router.refresh).toHaveBeenCalledTimes(2);
    m.api.mockRejectedValueOnce(new Error("contact not found"));
    await tab.press("Remove");
    expect(tab.alert()).toBe("contact not found");
    expect(m.router.refresh).toHaveBeenCalledTimes(2);
  });
});
