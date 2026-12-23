// The date of birth, asked once after a claim (registration follow-up C), driven through BOTH cards that claim: the emailed link's
// (ClaimSignIn) and the signed-in one (ClaimAccept). Claiming stays one tap: the question comes after the claim has been made, only when
// the server says the record has no date, and Skip goes exactly where the claim was going.
// Expected copy is read from the shipped dictionary, never typed here.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { ClaimAccept } from "@/components/claim-accept";
import { ClaimDobStep } from "@/components/claim-dob-step";
import { ClaimSignIn } from "@/components/claim-sign-in";
import { ApiError } from "@/lib/client";
import en from "@/dictionaries/en/ui.json";

const h = vi.hoisted(() => ({
  posts: [] as { url: string; json?: unknown }[],
  pushed: [] as string[],
  askDob: true,
  dobError: null as null | Error,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (to: string) => void h.pushed.push(to), refresh: () => {} }),
}));
vi.mock("@/lib/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  api: vi.fn(async (url: string, opts?: { json?: unknown }) => {
    h.posts.push({ url, json: opts?.json });
    if (url.endsWith("/dob")) {
      if (h.dobError) throw h.dobError;
      return { saved: true };
    }
    return { redirect: "/me?claimed=1", ask_dob: h.askDob };
  }),
}));

const flush = () => new Promise((r) => setTimeout(r, 0));
const dict = en as Record<string, string>;
const TOKEN = "pc_email-secret-0123";
const DOB_URL = `/api/claims/${TOKEN}/dob`;

const CARDS = [
  { name: "the emailed link's card", mount: () => renderIsland(ClaimSignIn, { token: TOKEN, email: "s***m@t***.local" }) },
  { name: "the signed-in card", mount: () => renderIsland(ClaimAccept, { token: TOKEN, personName: "Sam" }) },
];

const buttons = (tree: ReactElement[]) => tree.filter((el) => el.type === "button");
const press = (el: ReactElement) => (propsOf(el).onClick as () => void)();
const steps = (island: { tree: () => ReactElement[] }) => island.tree().filter((el) => el.type === ClaimDobStep);

/** The step's own island, mounted with the props the card gave it. */
function openStep(card: { tree: () => ReactElement[] }) {
  const [step] = steps(card);
  expect(step, "the card asks for the date of birth").toBeTruthy();
  const island = renderIsland(ClaimDobStep, propsOf(step!) as never);
  return {
    island,
    input: () => island.tree().find((el) => el.type === "input")!,
    button: (key: string) => buttons(island.tree()).find((el) => textOf(el) === dict[key])!,
    type: (value: string) =>
      (propsOf(island.tree().find((el) => el.type === "input")!).onChange as (e: unknown) => void)({ target: { value } }),
  };
}

beforeEach(() => {
  h.posts.length = 0;
  h.pushed.length = 0;
  h.askDob = true;
  h.dobError = null;
});

describe.each(CARDS)("$name", ({ mount }) => {
  it("one tap claims; the question follows in the same place, says why, and Save sends the date and goes on", async () => {
    const card = mount();
    press(buttons(card.tree())[0]!);
    await flush();
    expect(h.posts.map((p) => p.url)).toEqual([`/api/claims/${TOKEN}/accept`]);
    expect(h.pushed, "it waits for the answer").toEqual([]);

    const step = openStep(card);
    expect(step.island.text()).toContain(dict["claim.dob.title"]);
    expect(step.island.text()).toContain(dict["register.who.dob.hint"]);
    step.type("1994-03-08");
    press(step.button("claim.dob.save"));
    await flush();

    expect(h.posts.at(-1)).toEqual({ url: DOB_URL, json: { dob: "1994-03-08" } });
    expect(h.pushed).toEqual(["/me?claimed=1"]);
  });

  it("Skip goes on without sending a date", async () => {
    const card = mount();
    press(buttons(card.tree())[0]!);
    await flush();
    press(openStep(card).button("claim.dob.skip"));

    expect(h.pushed).toEqual(["/me?claimed=1"]);
    expect(h.posts.map((p) => p.url)).not.toContain(DOB_URL);
  });

  it("a record that already has a date is not asked about: the tap goes straight on", async () => {
    h.askDob = false;
    const card = mount();
    press(buttons(card.tree())[0]!);
    await flush();

    expect(steps(card)).toHaveLength(0);
    expect(h.pushed).toEqual(["/me?claimed=1"]);
  });
});

describe("the step's own answers", () => {
  it("Save with nothing filled in, a date that is no player's, and a failure: each says so, stays, and Skip still works", async () => {
    const card = CARDS[1]!.mount();
    press(buttons(card.tree())[0]!);
    await flush();
    const step = openStep(card);
    const alert = () => step.island.tree().find((el) => propsOf(el).role === "alert");

    press(step.button("claim.dob.save"));
    await flush();
    expect(textOf(alert() as ReactNode)).toBe(dict["register.errors.dob"]);
    for (const dob of ["0015-06-01", new Date().toISOString().slice(0, 10), "2999-01-01"]) {
      step.type(dob);
      press(step.button("claim.dob.save"));
      await flush();
      expect(textOf(alert() as ReactNode), dob).toBe(dict["register.errors.dobInvalid"]);
    }
    expect(h.posts.map((p) => p.url), "nothing was sent").not.toContain(DOB_URL);

    // The server's own refusal of the same thing (its clock can be a day ahead) reads the same.
    step.type("1994-03-08");
    h.dobError = new ApiError("server English", 422, "DOB_INVALID");
    press(step.button("claim.dob.save"));
    await flush();
    expect(textOf(alert() as ReactNode)).toBe(dict["register.errors.dobInvalid"]);

    h.dobError = new ApiError("server English", 500);
    press(step.button("claim.dob.save"));
    await flush();
    expect(textOf(alert() as ReactNode)).toBe(dict["claim.dob.failed"]);
    expect(h.pushed).toEqual([]);

    press(step.button("claim.dob.skip"));
    expect(h.pushed).toEqual(["/me?claimed=1"]);
  });

  // Once saved, a date under 16 locks the player's own settings and only an organiser can correct it: a slip must be caught first.
  it("a date under 16 is read back and saved only on a second yes; changing it goes back to the box with the date still in it", async () => {
    const card = CARDS[0]!.mount();
    press(buttons(card.tree())[0]!);
    await flush();
    const step = openStep(card);
    const year = new Date().getUTCFullYear() - 13;
    step.type(`${year}-01-02`);
    press(step.button("claim.dob.save"));
    await flush();
    expect(h.posts.map((p) => p.url), "not sent yet").not.toContain(DOB_URL);
    expect(step.island.text()).toContain(dict["claim.dob.confirm"]!.replace("{date}", `2 January ${year}`));
    expect(step.island.text()).toContain(dict["claim.dob.confirm.after"]);

    press(step.button("claim.dob.confirm.change"));
    expect(propsOf(step.input()).value).toBe(`${year}-01-02`);
    press(step.button("claim.dob.save"));
    await flush();
    press(step.button("claim.dob.confirm.save"));
    await flush();
    expect(h.posts.at(-1)).toEqual({ url: DOB_URL, json: { dob: `${year}-01-02` } });
    expect(h.pushed).toEqual(["/me?claimed=1"]);
  });

  it("moves the focus to the question when it asks, and back to the box's heading when the date is to be changed", async () => {
    const card = CARDS[0]!.mount();
    press(buttons(card.tree())[0]!);
    await flush();
    const step = openStep(card);
    // Both views' headings hold the one ref; without a DOM, this stands in for whichever of them is on the page.
    const heading = () => propsOf(step.island.tree().find((el) => el.type === "h2")!) as { ref: { current: unknown }; tabIndex: number };
    let focused = 0;
    heading().ref.current = { focus: () => void focused++ };
    step.type(`${new Date().getUTCFullYear() - 13}-01-02`);
    expect(focused, "typing moves nothing").toBe(0);
    press(step.button("claim.dob.save"));
    await flush();
    expect(textOf(step.island.tree().find((el) => el.type === "h2") as ReactNode)).toContain("under 16");
    expect([focused, heading().tabIndex]).toEqual([1, -1]);
    press(step.button("claim.dob.confirm.change"));
    await flush();
    expect(focused).toBe(2);
  });

  it("a failed save of a confirmed date goes back to the box and says so", async () => {
    const card = CARDS[0]!.mount();
    press(buttons(card.tree())[0]!);
    await flush();
    const step = openStep(card);
    step.type(`${new Date().getUTCFullYear() - 13}-01-02`);
    press(step.button("claim.dob.save"));
    await flush();
    h.dobError = new ApiError("server English", 500);
    press(step.button("claim.dob.confirm.save"));
    await flush();
    expect(textOf(step.island.tree().find((el) => propsOf(el).role === "alert") as ReactNode)).toBe(dict["claim.dob.failed"]);
    expect(step.input()).toBeTruthy();
    expect(h.pushed).toEqual([]);
  });

  it("every control is a 44px target", async () => {
    const card = CARDS[0]!.mount();
    press(buttons(card.tree())[0]!);
    await flush();
    const step = openStep(card);
    const controls = walk(step.island.tree()).filter((el) => el.type === "button" || el.type === "input");
    expect(new Set(controls).size).toBeGreaterThanOrEqual(3);
    for (const el of controls) expect(String(propsOf(el).className)).toContain("min-h-11");
    step.type(`${new Date().getUTCFullYear() - 13}-01-02`);
    press(step.button("claim.dob.save"));
    await flush();
    const asked = buttons(step.island.tree());
    expect(asked).toHaveLength(2);
    for (const el of asked) expect(String(propsOf(el).className)).toContain("min-h-11");
  });
});
