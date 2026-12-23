// Inviting a player: the pop-up that their row in the Players list and their own page both open, and the verbs on that page.
// The link the dialog can show is pinned by claim-link-no-capture.test.tsx. Sport: not applicable, a person belongs to no sport.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import { ClaimInviteDialog, InviteClaim } from "@/components/v2/invite-claim";
import { OfficialInviteForm } from "@/components/v2/officials-shared";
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

const settle = () => new Promise((done) => setTimeout(done, 0));
type Island = Pick<ReturnType<typeof renderIsland>, "tree">;
const button = (island: Island, label: string) => island.tree().find((el) => el.type === "button" && textOf([el]).startsWith(label));
const press = (island: Island, label: string) => (propsOf(button(island, label)!).onClick as () => unknown)();

beforeEach(() => {
  m.api.mockReset().mockResolvedValue({ claim_url: "https://example.com/claim/one-time", email_sent: false });
  m.refresh.mockReset();
  m.spanish = false;
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn() } });
});
afterEach(() => vi.unstubAllGlobals());

describe("the invite pop-up", () => {
  function open(invitedFocusId?: string) {
    const onClose = vi.fn();
    const island = renderIsland(ClaimInviteDialog, { personId: "p-1", personName: "Aisha Okafor", onClose, invitedFocusId });
    const close = () => (propsOf(island.tree().find((el) => el.type === Modal)!).onClose as () => void)();
    const send = () => {
      const input = island.tree().find((el) => el.type === "input")!;
      (propsOf(input).onChange as (e: object) => void)({ target: { value: "aisha@example.com" } });
      (propsOf(island.tree().find((el) => el.type === "form")!).onSubmit as (e: object) => void)({ preventDefault: () => {} });
    };
    return { island, onClose, close, send };
  }

  it("does not close while the invite is on its way: its answer, and the link that is shown once, need the dialog", async () => {
    const f = open();
    let answer!: (v: object) => void;
    m.api.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    f.send();
    f.close();
    expect(f.onClose, "still open").not.toHaveBeenCalled();
    answer({ claim_url: "https://example.com/claim/one-time", email_sent: false });
    await settle();
    expect(f.island.text()).toContain("https://example.com/claim/one-time");
    expect(m.refresh, "the page behind it is read again").toHaveBeenCalledTimes(1);
    f.close();
    expect(f.onClose).toHaveBeenCalledTimes(1);
  });

  it("says what came of it out loud, and closing it after that leads where it was told to", async () => {
    const f = open("player-p-1");
    const said = (role: string) => textOf(f.island.tree().filter((el) => propsOf(el).role === role));
    const focusTo = () => propsOf(f.island.tree().find((el) => el.type === Modal)!).returnFocusId;
    m.api.mockRejectedValueOnce(new Error("Not an address"));
    f.send();
    await settle();
    expect([said("alert"), focusTo()], "nobody was invited: back to the button").toEqual(["Not an address", undefined]);
    f.send();
    await settle();
    expect([said("alert"), focusTo()]).toEqual([expect.stringContaining("The email didn't go out"), "player-p-1"]);
    m.api.mockResolvedValueOnce({ claim_url: "https://example.com/claim/one-time", email_sent: true });
    const sent = open();
    sent.send();
    await settle();
    expect(textOf(sent.island.tree().filter((el) => propsOf(el).role === "status"))).toBe("Invite emailed to aisha@example.com.");
  });

  it("talks about the link it shows only when it shows one; an email that went out has its own words", async () => {
    const failed = open();
    failed.send();
    await settle();
    expect(failed.island.text()).toContain("only shown here once");
    m.api.mockResolvedValueOnce({ claim_url: "https://example.com/claim/one-time", email_sent: true });
    const sent = open();
    sent.send();
    await settle();
    expect(sent.island.text()).toContain("Invite emailed to aisha@example.com.");
    expect(sent.island.text()).toContain("The link in the email works for 14 days. Only that address can accept it.");
    expect(sent.island.text()).not.toContain("only shown here once");
  });

  it("every word in it is the reader's: a refusal without a reason, copying the link, and being done", async () => {
    m.spanish = true;
    const f = open();
    m.api.mockRejectedValueOnce("no reason given");
    f.send();
    await settle();
    expect(textOf(f.island.tree().filter((el) => String(propsOf(el).className).includes("text-red-600")))).toBe("Error");
    f.send();
    await settle();
    press(f.island, "Copiar");
    expect(button(f.island, "Copiado")).toBeDefined();
    press(f.island, "Listo");
    expect(f.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("an official's invite form", () => {
  it("says what came of it out loud, and tells the dialog round it when it is on its way and when it is out", async () => {
    const onState = vi.fn();
    const form = renderIsland(OfficialInviteForm, { officialId: "o-1", initialEmail: "ana@example.com", onClose: vi.fn(), onState });
    const said = (role: string) => textOf(form.tree().filter((el) => propsOf(el).role === role));
    const send = async () => {
      (propsOf(form.tree().find((el) => el.type === "form")!).onSubmit as (e: object) => void)({ preventDefault: () => {} });
      expect(propsOf(button(form, "Cancel")!).disabled).toBe(true);
      await settle();
    };
    m.api.mockRejectedValueOnce(new Error("Not an address"));
    await send();
    expect([said("alert"), said("status")]).toEqual(["Not an address", ""]);
    m.api.mockResolvedValueOnce({ claim_url: "https://example.com/claim/one-time", email_sent: true });
    await send();
    expect([said("alert"), said("status")]).toEqual(["", "Invite sent"]);
    expect(onState.mock.calls.flat()).toEqual(["sending", "asking", "sending", "sent"]);

    const failed = renderIsland(OfficialInviteForm, { officialId: "o-1", initialEmail: "ana@example.com", onClose: vi.fn() });
    (propsOf(failed.tree().find((el) => el.type === "form")!).onSubmit as (e: object) => void)({ preventDefault: () => {} });
    await settle();
    expect(textOf(failed.tree().filter((el) => propsOf(el).role === "alert"))).toContain("The email didn't go out");
  });
});

describe("InviteClaim, on a player's page", () => {
  const PERSON = { personId: "p-1", personName: "Aisha Okafor", claimed: false, claimPending: false };

  it("opens the pop-up, which stays while the page behind it turns to invited; closed, it is gone", () => {
    const island = renderIsland(InviteClaim, PERSON);
    const popup = () => island.tree().find((el) => el.type === ClaimInviteDialog);
    expect(popup()).toBeUndefined();
    press(island, "Invite to claim");
    expect(propsOf(popup()!)).toMatchObject({ personId: "p-1", personName: "Aisha Okafor" });
    island.rerender({ ...PERSON, claimPending: true });
    expect(popup(), "its answer is still being read").toBeDefined();
    (propsOf(popup()!).onClose as () => void)();
    expect(popup()).toBeUndefined();
    expect(button(island, "Withdraw invite")).toBeDefined();
  });

  it("an invite that could not be withdrawn says why, until the next one is started", async () => {
    const island = renderIsland(InviteClaim, { ...PERSON, claimPending: true });
    m.api.mockRejectedValueOnce(new Error("Invite already withdrawn"));
    press(island, "Withdraw invite");
    await settle();
    expect(island.text()).toContain("Invite already withdrawn");
    island.rerender(PERSON);
    press(island, "Invite to claim");
    (propsOf(island.tree().find((el) => el.type === ClaimInviteDialog)!).onClose as () => void)();
    expect(island.text(), "that was about the last invite").not.toContain("Invite already withdrawn");
  });
});
