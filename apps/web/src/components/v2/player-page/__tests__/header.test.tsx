// The top of a player's page: who they are, what the public sees of them, and what an editor can do. Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { MergeConfirmDialog } from "@/components/v2/duplicates-panel";
import { PlayerHeader } from "@/components/v2/player-page/header";
import { MergeWithAnother } from "@/components/v2/player-page/merge-with-another";
import en from "@/dictionaries/en/ui.json";

const m = vi.hoisted(() => ({ api: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: m.api }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: m.refresh, push: vi.fn(), replace: m.replace }) }));

const PERSON = {
  id: "p-1", full_name: "Aisha Okafor", dob: "2001-02-04", gender: "f", consent: { public_name: true, public_photo: false },
  external_ref: "RSH-0412", photo_path: null, user_id: null, claim_pending: false,
};

describe("PlayerHeader", () => {
  const facts = (person: object) => {
    const html = renderToStaticMarkup(<PlayerHeader person={{ ...PERSON, ...person } as never} storageBase="https://cdn.test" locale="en" ui={en as never} />);
    expect(html).toContain(">Aisha Okafor</h1>");
    const pairs = [...html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)];
    return Object.fromEntries(pairs.map(([, k, v]) => [k!.replace(/<[^>]+>/g, "").trim(), v!.replace(/<[^>]+>/g, "").trim()]));
  };

  it("says what is stored and what the public sees", () => {
    expect(facts({})).toEqual({
      "Date of birth": "4 Feb 2001", Gender: "Female", "Player ID": "RSH-0412", "Public name": "Shown", "Public photo": "Hidden", Account: "Not linked",
    });
    expect(facts({ dob: null, gender: null, external_ref: null, claim_pending: true })).toMatchObject({
      "Date of birth": "Not set", Gender: "Not set", "Player ID": "Not set", Account: "Invite pending",
    });
    expect(facts({ user_id: "u-1", claim_pending: true }).Account, "an account outranks an old invite").toBe("Claimed");
  });
});

describe("MergeWithAnother", () => {
  const other = (n: number, over: object = {}) => ({ ...PERSON, id: `q-${n}`, full_name: `Holly ${n}`, external_ref: `H-${n}`, ...over });

  it("opens on the people of the same name, finds another by name or ID, and keeps this player", async () => {
    m.api.mockReset()
      .mockResolvedValueOnce({ items: [PERSON, other(1), other(2, { full_name: "Aisha Okafor" })], nextCursor: "more" })
      .mockResolvedValueOnce({ items: [other(3)], nextCursor: null });
    const island = renderIsland(MergeWithAnother, { orgSlug: "riverside", person: PERSON, query: { q: "", club: "", added: false, page: 1, per: 25 } } as never);
    const open = island.tree().find((el) => el.type === "button")!;
    expect(textOf([open])).toBe(en["persons.page.merge"]);
    await (propsOf(open).onClick as () => Promise<void>)();
    expect(m.api.mock.calls.map((c) => c[0]), "every page of them, past the first hundred").toEqual([
      "/api/v1/persons?limit=100",
      "/api/v1/persons?limit=100&cursor=more",
    ]);
    const picks = () => island.tree().filter((el) => propsOf(el)["data-merge-with"] !== undefined).map((el) => propsOf(el)["data-merge-with"]);
    const type = (value: string) => (propsOf(island.tree().find((el) => el.type === "input")!).onChange as (e: unknown) => void)({ target: { value } });
    expect(picks(), "the likely duplicate, never the player themselves").toEqual(["q-2"]);
    type("holly");
    expect(picks()).toEqual(["q-1", "q-3"]);
    type("h-3");
    expect(picks()).toEqual(["q-3"]);

    (propsOf(island.tree().find((el) => propsOf(el)["data-merge-with"] === "q-3")!).onClick as () => void)();
    const dialog = propsOf(island.tree().find((el) => el.type === MergeConfirmDialog)!);
    expect([(dialog.a as { id: string }).id, (dialog.b as { id: string }).id], "this player is the one kept").toEqual(["p-1", "q-3"]);

    // Swapped in the dialog: the page follows whoever was kept.
    (dialog.onMerged as (r: unknown, kept: object, gone: object) => void)({}, other(3), PERSON);
    expect(m.replace.mock.calls).toEqual([["/o/riverside/directory/players/q-3"]]);
  });
});
