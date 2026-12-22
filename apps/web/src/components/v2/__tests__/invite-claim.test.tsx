// "Invite to claim" on the Players list's row and on a player's page: closing, opening again, and its words in the reader's language.
// The link the dialog can show is pinned by claim-link-no-capture.test.tsx. Sport: not applicable, a person belongs to no sport.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import { InviteClaim } from "@/components/v2/invite-claim";
import es from "@/dictionaries/es/ui.json";
import { t, type TKey } from "@/lib/i18n-runtime";

const m = vi.hoisted(() => ({ api: vi.fn(), refresh: vi.fn(), spanish: false }));
// No provider tree in this harness: the reader's language is handed to `useMsg` here.
vi.mock("@/components/i18n/dict-provider", async (original) => {
  const actual = await original<typeof import("@/components/i18n/dict-provider")>();
  const inSpanish = (key: string, vars?: Record<string, string | number>) => t(es as never, key as TKey, vars);
  return { ...actual, useMsg: () => (m.spanish ? inSpanish : actual.useMsg()) };
});
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: m.api }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: m.refresh }) }));

const PERSON = { personId: "p-1", personName: "Aisha Okafor", claimed: false, claimPending: false };

function mount() {
  const island = renderIsland(InviteClaim, PERSON);
  const button = (label: string) => island.tree().find((el) => el.type === "button" && textOf([el]).startsWith(label));
  const press = (label: string) => (propsOf(button(label)!).onClick as () => unknown)();
  const dialog = () => island.tree().find((el) => el.type === Modal);
  const close = () => (propsOf(dialog()!).onClose as () => void)();
  const send = () => {
    const input = island.tree().find((el) => el.type === "input")!;
    (propsOf(input).onChange as (e: object) => void)({ target: { value: "aisha@example.com" } });
    (propsOf(island.tree().find((el) => el.type === "form")!).onSubmit as (e: object) => void)({ preventDefault: () => {} });
  };
  return { island, button, press, dialog, close, send };
}
const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  m.api.mockReset().mockResolvedValue({ claim_url: "https://example.com/claim/one-time", email_sent: false });
  m.refresh.mockReset();
  m.spanish = false;
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn() } });
});
afterEach(() => vi.unstubAllGlobals());

describe("InviteClaim", () => {
  it("does not close while the invite is on its way: its answer, and the link that is shown once, need the dialog", async () => {
    const f = mount();
    let answer!: (v: object) => void;
    m.api.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    f.press("Invite to claim");
    f.send();
    f.close();
    expect(f.dialog(), "still open").toBeDefined();
    answer({ claim_url: "https://example.com/claim/one-time", email_sent: false });
    await settle();
    expect(f.island.text()).toContain("https://example.com/claim/one-time");
    f.close();
    expect(f.dialog()).toBeUndefined();
  });

  it("after the invite is withdrawn it opens on an empty form, with nothing left from before", async () => {
    const f = mount();
    f.press("Invite to claim");
    f.send();
    await settle();
    f.press("Done");
    f.island.rerender({ ...PERSON, claimPending: true });
    m.api.mockRejectedValueOnce(new Error("Invite already withdrawn"));
    f.press("Withdraw invite");
    await settle();
    expect(f.island.text(), "the row says why").toContain("Invite already withdrawn");

    f.island.rerender(PERSON);
    f.press("Invite to claim");
    expect(propsOf(f.island.tree().find((el) => el.type === "input")!).value).toBe("");
    expect(f.island.text()).not.toContain("one-time");
    expect(f.island.text(), "that was about the last invite").not.toContain("Invite already withdrawn");
  });

  it("every word in it is the reader's: a refusal without a reason, copying the link, and being done", async () => {
    m.spanish = true;
    const f = mount();
    f.press("Invitar a reclamar");
    m.api.mockRejectedValueOnce("no reason given");
    f.send();
    await settle();
    expect(textOf(f.island.tree().filter((el) => String(propsOf(el).className).includes("text-red-600")))).toBe("Error");
    f.send();
    await settle();
    f.press("Copiar");
    expect(f.button("Copiado")).toBeDefined();
    f.press("Listo");
    expect(f.dialog()).toBeUndefined();
  });
});
