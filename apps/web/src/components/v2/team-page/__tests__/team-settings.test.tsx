// A team's badge and the club it belongs to, from the team page. The real component; the API, the dialog and the router are stood in for.
// Sport: not applicable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { TeamSettings } from "../team-settings";

const m = vi.hoisted(() => ({ api: vi.fn(), confirm: vi.fn(), router: { refresh: vi.fn() } }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: m.api }));
vi.mock("next/navigation", () => ({ useRouter: () => m.router }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => m.confirm }));

type Club = { id: string; name: string; logo_path: string | null } | null;
const RIVERSIDE: Club = { id: "c-1", name: "Riverside FC", logo_path: "org-logos/c.png" };

function drive(club: Club, logo_path: string | null = null) {
  const props = (now: Club) => ({
    team: { id: "t-1", name: "Riverside Men", logo_path, club: now },
    clubs: [{ id: "c-1", name: "Riverside FC" }, { id: "c-2", name: "Northgate" }],
    viewerPlan: "pro" as const,
  });
  const island = renderIsland(TeamSettings, props(club));
  const all = () => island.tree().map((el) => ({ el, props: propsOf(el), text: textOf(el).trim() }));
  const button = (name: string) => all().find(({ el, text }) => el.type === "button" && text === name)!;
  return {
    buttons: () => all().filter(({ el }) => el.type === "button").map(({ text }) => text),
    press: async (name: string) => {
      (button(name).props.onClick as () => void)();
      await new Promise((resolve) => setTimeout(resolve));
    },
    enabled: (name: string) => button(name).props.disabled !== true,
    choose: (id: string) => (all().find(({ el }) => el.type === "select")!.props.onChange as (e: unknown) => void)({ target: { value: id } }),
    pick: (file: File) => (all().find(({ props: p }) => p.type === "file")!.props.onChange as (e: unknown) => void)({ target: { files: [file], value: "x" } }),
    alert: () => all().find(({ props: p }) => p.role === "alert")?.text,
    now: (next: Club) => island.rerender(props(next)),
  };
}

beforeEach(() => {
  m.api.mockReset().mockResolvedValue({});
  m.confirm.mockReset().mockResolvedValue(true);
  m.router.refresh.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("the club a team belongs to", () => {
  it("moves to another club, and only once another one is chosen", async () => {
    const team = drive(RIVERSIDE);
    expect(team.enabled("Change club")).toBe(false);
    team.choose("c-2");
    await team.press("Change club");
    expect(m.api.mock.calls).toEqual([["/api/v1/teams/t-1", { method: "PATCH", json: { club_id: "c-2" } }]]);
    expect(m.confirm, "the team is in a club all the while").not.toHaveBeenCalled();
    expect(m.router.refresh).toHaveBeenCalledTimes(1);
    team.now({ id: "c-2", name: "Northgate", logo_path: null });
    expect(team.enabled("Change club")).toBe(false);
  });

  it("leaves its club only after a yes", async () => {
    const team = drive(RIVERSIDE);
    team.choose("");
    m.confirm.mockResolvedValueOnce(false);
    await team.press("Change club");
    expect(m.api).not.toHaveBeenCalled();
    expect(m.confirm.mock.calls[0]![0].size, "44px buttons on a phone").toBe("touch");
    expect(m.confirm.mock.calls[0]![0].body).toBe("Detach Riverside Men from this club? The team keeps its players — it just leaves the club.");
    await team.press("Change club");
    expect(m.api.mock.calls).toEqual([["/api/v1/teams/t-1", { method: "PATCH", json: { club_id: null } }]]);
  });

  it("a refusal is shown, and nothing is read again", async () => {
    m.api.mockRejectedValueOnce(new Error("club not found"));
    const team = drive(null);
    team.choose("c-2");
    await team.press("Change club");
    expect(team.alert()).toBe("club not found");
    expect(m.router.refresh).not.toHaveBeenCalled();
  });
});

describe("the team's badge", () => {
  it("says what the button does to what the team wears now", () => {
    const own = "org-logos/t.png";
    const badges = (club: Club, logo: string | null) => drive(club, logo).buttons().filter((name) => name !== "Change club");
    expect(badges(RIVERSIDE, null)).toEqual(["Override club crest"]);
    expect(badges(RIVERSIDE, own)).toEqual(["Change badge", "Use club crest"]);
    expect(badges(null, null)).toEqual(["Upload badge"]);
    expect(badges(null, own)).toEqual(["Change badge", "Remove badge"]);
    // A club without a crest has none to fall back to.
    expect(badges({ ...RIVERSIDE!, logo_path: null }, null)).toEqual(["Upload badge"]);
  });

  it("sends the picture that was picked, and says why when it is refused", async () => {
    const sent = vi.fn().mockResolvedValueOnce(Response.json({ ok: true, data: {} })).mockResolvedValueOnce(Response.json({ ok: false, error: { code: "TOO_LARGE", message: "logo exceeds 2 MB" } }, { status: 413 }));
    vi.stubGlobal("fetch", sent);
    const team = drive(RIVERSIDE);
    const picture = new File(["x"], "badge.png", { type: "image/png" });
    team.pick(picture);
    await vi.waitFor(() => expect(m.router.refresh).toHaveBeenCalledTimes(1));
    const [url, init] = sent.mock.calls[0]!;
    expect([url, init.method, (init.body as FormData).get("file")]).toEqual(["/api/v1/teams/t-1/logo", "POST", picture]);
    team.pick(picture);
    await vi.waitFor(() => expect(team.alert()).toBe("logo exceeds 2 MB"));
    expect(m.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("gives its own badge up", async () => {
    await drive(RIVERSIDE, "org-logos/t.png").press("Use club crest");
    expect(m.api.mock.calls).toEqual([["/api/v1/teams/t-1/logo", { method: "DELETE" }]]);
    expect(m.router.refresh).toHaveBeenCalledTimes(1);
  });
});
