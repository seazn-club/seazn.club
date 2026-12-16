// Owner ruling 2026-11-01: the add-entrant form gets "New player". A late arrival is often not in Players yet, so the
// organiser creates the person through the EXISTING `POST /api/v1/persons`, they are selected through the form's own pick
// path, and the organiser stays in the form. Every entrant kind, every format. Owner 2026-12-08: a "+ New player" button
// opens a panel holding the Players page's own form (`PersonForm`, pinned in person-form.test.tsx).
//
// G5 #63: a PAIR no longer picks from Players - it takes two typed names (entrants-panel-add-form-keys.test.tsx) - so the
// two-seat cases below run on a team capped at two (`TWO`), the other kind with seats that fill. (A pair picks chips again, and a
// team picks them as seats, G5 option B: the team's seats are read by `selected` below; their own cases are in
// entrants-panel-team-chips.test.tsx.)
//
// Driven through the form's real handlers (the button's onClick, the panel's `onCreate` / `onClose`) with the API
// mocked at `apiV1`. Expected copy is read from the en dictionary; expected names come from the test's own inputs.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Children, type ReactElement, type ReactNode } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { NewEntrantFields } from "@/components/v2/entrants-panel";
import { NewPlayerDialog } from "@/components/v2/new-player-dialog";
import type { EffectiveEntrantModel, EntrantKind } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

type Answer = () => unknown;
const api = vi.hoisted(() => ({ posts: [] as Record<string, unknown>[], answers: [] as (() => unknown)[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: Record<string, unknown> }) => {
      if (url === "/api/v1/persons" && options?.method === "POST") {
        api.posts.push(options.json!);
        const answer = api.answers.shift();
        if (!answer) throw new Error("no POST /persons answer queued");
        return answer();
      }
      throw new Error(`unexpected apiV1 ${options?.method ?? "GET"} ${url}`);
    }),
  };
});
const { ApiV1Error } = await import("@/lib/client-v1");

const EN = en as unknown as Record<string, string>;
const person = (id: string, full_name: string) => ({ id, full_name, dob: null, gender: null });
const created = (id: string, full_name: string): Answer => () => person(id, full_name);

/** A team capped at two: the two-seat picker a pair used to be. */
const TWO = 2;
const modelOf = (kind: EntrantKind, maxTeamMembers: number | null = null): EffectiveEntrantModel => ({
  kinds: [kind],
  defaultKind: kind,
  squadNumbers: false,
  captain: false,
  maxTeamMembers,
});

/** What the panel's form hands back for a name typed and nothing else touched: the Players form's own defaults. */
const bare = (full_name: string) => ({ full_name, dob: null, gender: null, consent: { public_name: false, public_photo: false } });

type Island = Pick<ReturnType<typeof renderIsland>, "tree" | "text">;
function drive<I extends Island>(island: I) {
  const byTestId = (id: string): ReactElement | undefined => island.tree().find((el) => propsOf(el)["data-testid"] === id);
  const must = (id: string) => {
    const el = byTestId(id);
    if (!el) throw new Error(`no ${id}`);
    return el;
  };
  const panel = () => island.tree().find((el) => el.type === NewPlayerDialog);
  const panelProps = () => {
    const el = panel();
    if (!el) throw new Error("the New player panel is not open");
    return propsOf(el) as unknown as Parameters<typeof NewPlayerDialog>[0];
  };
  const open = () => (propsOf(must("new-player-open")).onClick as () => void)();
  /** Open the panel if shut, then submit its form. */
  const create = (name: string, over: Record<string, unknown> = {}, photo: File | null = null) => {
    if (!panel()) open();
    return panelProps().onCreate({ ...bare(name), ...over }, photo);
  };
  const close = () => panelProps().onClose();
  // Who is picked: the seat chips of an individual's one seat or a team's squad (G5 individual and team forms: a picked player
  // leaves the list for a seat).
  const selected = () =>
    island
      .tree()
      .filter((el) => /^entrants-add-(individual|team)-seat-\d+$/.test(String(propsOf(el)["data-testid"])) && propsOf(el)["data-filled"] === "true")
      .map((el) => textOf([el]).replace(/×/g, "").trim());
  /** The one note: inside the panel while it is open, under the button once it is shut. */
  const note = () => {
    const p = panel();
    if (p) return panelProps().note;
    const el = byTestId("new-player-note");
    return el && textOf([el]) !== "" ? { tone: propsOf(el)["data-tone"], text: textOf([el]) } : null;
  };
  const entrantName = () => {
    const el = island.tree().find((e) => e.type === "input" && propsOf(e).placeholder === EN["entrants.add.namePlaceholder.individual"]);
    return el ? propsOf(el).value : undefined;
  };
  const tapChip = (text: string) => (propsOf(island.tree().find((el) => el.type === "button" && textOf([el]) === text)!).onClick as () => void)();
  return { island, byTestId, must, panel, panelProps, open, create, close, selected, note, entrantName, tapChip };
}

function mount(
  kind: EntrantKind,
  directory = [person("p1", "Ana López"), person("p2", "Ben Okafor")],
  maxTeamMembers: number | null = null,
  extra: Record<string, unknown> = {},
) {
  api.posts = [];
  api.answers = [];
  const onPersonCreated = vi.fn();
  const props = {
    persons: directory,
    entrantModel: modelOf(kind, maxTeamMembers),
    busy: false,
    onSubmit: async () => undefined,
    onPersonCreated,
    ...extra,
  };
  const island = renderIsland(NewEntrantFields, props as never);
  return { ...drive(island), props, onPersonCreated };
}
const openButton = (f: { must: (id: string) => ReactElement }) => propsOf(f.must("new-player-open"));
const done = (key: string, vars: Record<string, string> = {}) => ({
  tone: "done",
  text: Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, v), EN[key]!),
});

afterEach(() => vi.unstubAllGlobals());

describe("New player on the add-entrant form: the button and its panel (owner 2026-12-08)", () => {
  it("one '+ New player' button, no inline name box or Create; the panel is shut until it is pressed", () => {
    const f = mount("individual");
    expect(textOf([f.must("new-player-open")])).toBe(`+ ${EN["entrants.add.newPlayer.label"]}`);
    expect(openButton(f).type, "never submits the entry form").toBe("button");
    expect(openButton(f)["aria-haspopup"]).toBe("dialog");
    expect(f.byTestId("new-player-name")).toBeUndefined();
    expect(f.byTestId("new-player-add")).toBeUndefined();
    expect(f.panel()).toBeUndefined();
    f.open();
    expect(f.panel()).toBeDefined();
  });

  it("the button sits at the far right of its row, with its note under it (owner 2026-12-08)", () => {
    // G5 individual form: the shared picker's "New player" box, a row holding the button at the far end, then the note under it.
    const f = mount("individual");
    const [row, note] = Children.toArray(propsOf(f.must("new-player")).children as ReactNode) as ReactElement[];
    expect(String(propsOf(row!).className).split(" "), "the button's row is end-aligned").toEqual(expect.arrayContaining(["flex", "justify-end"]));
    expect(propsOf(propsOf(row!).children as ReactElement)["data-testid"], "the button is in that row").toBe("new-player-open");
    expect(propsOf(note!)["data-testid"], "and the note follows the row, under the button").toBe("new-player-note");
  });

  it("Cancel / Escape (the panel's onClose) leaves the entry form exactly as it was", () => {
    const f = mount("individual");
    f.tapChip("Ana López");
    const seed = f.island.tree().find((el) => el.type === "input" && propsOf(el).type === "number")!;
    (propsOf(seed).onChange as (e: unknown) => void)({ target: { value: "3" } });
    const snapshot = () => [f.selected(), f.entrantName(), propsOf(f.island.tree().find((el) => el.type === "input" && propsOf(el).type === "number")!).value];
    const before = snapshot();
    expect(before, "premise").toEqual([["Ana López"], "Ana López", "3"]);
    f.open();
    f.close();
    expect(f.panel()).toBeUndefined();
    expect(snapshot()).toEqual(before);
    expect(f.note()).toBeNull();
    expect(api.posts).toEqual([]);
  });

  it("focus returns to the button when the panel shuts", () => {
    const f = mount("individual");
    const focus = vi.fn();
    (openButton(f).ref as { current: unknown }).current = { focus, disabled: false };
    expect(focus, "never on first render").not.toHaveBeenCalled();
    f.open();
    expect(focus, "not while the panel is open").not.toHaveBeenCalled();
    f.close();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("when the create filled the last seat the button is off, so focus goes to the note instead", async () => {
    const f = mount("team", [person("p1", "Ana López")], TWO);
    f.tapChip("Ana López");
    const button = { focus: vi.fn(), disabled: true };
    const noteBox = { focus: vi.fn() };
    (openButton(f).ref as { current: unknown }).current = button;
    (propsOf(f.must("new-player-note")).ref as { current: unknown }).current = noteBox;
    f.open();
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng");
    expect(openButton(f).disabled, "premise: seats full").toBe(true);
    expect(noteBox.focus).toHaveBeenCalledTimes(1);
    expect(button.focus).not.toHaveBeenCalled();
  });
});

describe("New player on the add-entrant form: Create", () => {
  it("creates through POST /api/v1/persons, selects them, shuts the panel, for every kind that picks", async () => {
    let checked = 0;
    for (const kind of ["individual", "team"] as const) {
      const f = mount(kind);
      api.answers.push(created("p9", "Zoe Ng"));
      await f.create("  Zoe Ng  ");
      expect(api.posts, kind).toEqual([bare("Zoe Ng")]);
      expect(f.selected(), `${kind}: the new person is picked`).toEqual(["Zoe Ng"]);
      expect(f.panel(), `${kind}: the panel shuts`).toBeUndefined();
      expect(f.onPersonCreated, `${kind}: the panel's Players list learns the person`).toHaveBeenCalledWith(person("p9", "Zoe Ng"));
      expect(f.note(), kind).toEqual(done("entrants.add.newPlayer.created", { name: "Zoe Ng" }));
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("sends the date of birth, gender and consent the panel collected, untouched", async () => {
    const f = mount("individual");
    const details = { dob: "2001-02-03", gender: "f", consent: { public_name: true, public_photo: true } };
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng", details);
    expect(api.posts).toEqual([{ full_name: "Zoe Ng", ...details }]);
  });

  it("a photo is uploaded to the new person, as the Players page does", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const f = mount("individual");
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng", {}, new File(["x"], "z.png", { type: "image/png" }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0] as unknown[])[0]).toBe("/api/v1/persons/p9/photo");
    expect(f.selected()).toEqual(["Zoe Ng"]);
    expect(f.note()).toEqual(done("entrants.add.newPlayer.created", { name: "Zoe Ng" }));
  });

  it("a photo that fails to upload still leaves the person selected, and says so (no second person on a retry)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const f = mount("individual");
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng", {}, new File(["x"], "z.png", { type: "image/png" }));
    expect(f.selected()).toEqual(["Zoe Ng"]);
    expect(f.panel()).toBeUndefined();
    expect(f.onPersonCreated).toHaveBeenCalledTimes(1);
    expect(f.note()).toEqual({ tone: "error", text: EN["entrants.add.newPlayer.photoFailed"]!.replace("{name}", "Zoe Ng") });
  });

  it("an individual has ONE seat (G5 individual form): with a player picked New player is off and creates nobody; take them out and a new person takes the seat", async () => {
    const f = mount("individual");
    f.tapChip("Ana López");
    expect(f.selected(), "premise").toEqual(["Ana López"]);
    expect(openButton(f).disabled, "the one seat is full").toBe(true);
    api.answers.push(created("p9", "Zoe Ng"));
    f.open();
    await f.panelProps().onCreate(bare("Zoe Ng"), null);
    expect(api.posts, "a stale submit creates nobody").toEqual([]);
    expect(f.selected()).toEqual(["Ana López"]);
    // The positive pair: the seat is freed, and the same create now lands.
    (propsOf(f.must("entrants-add-individual-remove-1")).onClick as () => void)();
    expect(openButton(f).disabled).toBe(false);
    await f.panelProps().onCreate(bare("Zoe Ng"), null);
    expect(api.posts).toEqual([bare("Zoe Ng")]);
    expect(f.selected()).toEqual(["Zoe Ng"]);
  });

  it("two New players back to back fill a two-seat team; the button is then off with the seats full", async () => {
    const f = mount("team", undefined, TWO);
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng");
    expect(openButton(f).disabled, "one seat left").toBe(false);
    api.answers.push(created("p10", "Yuki Sato"));
    await f.create("Yuki Sato");
    expect(api.posts.map((p) => p.full_name)).toEqual(["Zoe Ng", "Yuki Sato"]);
    expect(f.selected()).toEqual(["Zoe Ng", "Yuki Sato"]);
    expect(openButton(f).disabled, "seats full").toBe(true);
  });

  it("a stale submit from a panel opened before the seats filled mints no third person", async () => {
    const f = mount("team", undefined, TWO);
    f.open();
    const stale = () => f.panelProps().onCreate(bare("Xia Wu"), null);
    f.tapChip("Ana López");
    f.tapChip("Ben Okafor");
    await stale();
    expect(api.posts).toEqual([]);
    expect(f.selected()).toEqual(["Ana López", "Ben Okafor"]);
  });

  it("a team takes a free seat up to its cap, and no further", async () => {
    const f = mount("team", [person("p1", "Ana López")], 2);
    f.tapChip("Ana López");
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng");
    expect(f.selected()).toEqual(["Ana López", "Zoe Ng"]);
    expect(openButton(f).disabled).toBe(true);
  });

  it("a name Players already holds (any case, any spacing at the ends) selects that person and creates nothing", async () => {
    let checked = 0;
    for (const typed of ["ana lópez", "  ANA LÓPEZ  ", "Ana López"]) {
      const f = mount("individual");
      await f.create(typed);
      expect(api.posts, typed).toEqual([]);
      expect(f.selected(), typed).toEqual(["Ana López"]);
      expect(f.panel(), typed).toBeUndefined();
      expect(f.note(), typed).toEqual(done("entrants.add.newPlayer.existing"));
      expect(f.onPersonCreated).not.toHaveBeenCalled();
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a duplicate of someone already picked keeps them picked (never toggles them off)", async () => {
    const f = mount("team", undefined, TWO);
    f.tapChip("Ana López");
    await f.create("ana lópez");
    expect(f.selected()).toEqual(["Ana López"]);
    expect(api.posts).toEqual([]);
  });

  it("a person created moments ago is a duplicate too: the same name twice mints ONE person", async () => {
    const f = mount("team", undefined, TWO);
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng");
    await f.create("zoe ng");
    expect(api.posts).toHaveLength(1);
    expect(f.selected()).toEqual(["Zoe Ng"]);
    expect(f.note()?.text).toBe(EN["entrants.add.newPlayer.existing"]);
  });

  it("a whitespace name is refused before any request, inside the open panel", async () => {
    let checked = 0;
    for (const typed of ["", "   ", "\t"]) {
      const f = mount("individual");
      await f.create(typed);
      expect(api.posts, JSON.stringify(typed)).toEqual([]);
      expect(f.selected()).toEqual([]);
      expect(f.panel(), "stays open").toBeDefined();
      expect(f.note(), JSON.stringify(typed)).toEqual({ tone: "error", text: EN["entrants.add.newPlayer.empty"] });
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a double submit creates ONE person, and the panel cannot be shut while it is in flight", async () => {
    const f = mount("individual");
    f.open();
    let release!: (v: unknown) => void;
    api.answers.push(() => new Promise((r) => (release = r)));
    const submit = f.panelProps().onCreate;
    const first = submit(bare("Zoe Ng"), null);
    const second = submit(bare("Zoe Ng"), null); // the SAME stale handler, as a fast second tap is
    expect(f.panelProps().busy, "busy while in flight").toBe(true);
    f.close();
    expect(f.panel(), "Escape mid-create would pick someone after a Cancel").toBeDefined();
    release(person("p9", "Zoe Ng"));
    await Promise.all([first, second]);
    expect(api.posts).toHaveLength(1);
    expect(f.selected()).toEqual(["Zoe Ng"]);
  });

  it("a failed create says so in the panel, picks nobody, and lets the organiser retry", async () => {
    const f = mount("individual");
    api.answers.push(() => {
      throw new ApiV1Error("English from the server", 500, "INTERNAL", undefined);
    });
    await f.create("Zoe Ng");
    expect(f.panel(), "stays open, with what was typed").toBeDefined();
    expect(f.note()).toEqual({ tone: "error", text: EN["entrants.add.newPlayer.failed"] });
    expect(f.panelProps().busy).toBe(false);
    expect(f.selected()).toEqual([]);
    expect(f.onPersonCreated).not.toHaveBeenCalled();
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng");
    expect(f.selected()).toEqual(["Zoe Ng"]);
  });

  it("an error left in a panel that was shut is gone when it opens again", async () => {
    const f = mount("individual");
    await f.create("  ");
    f.close();
    expect(f.note()).toBeNull();
    f.open();
    expect(f.note()).toBeNull();
  });

  it("the new person's chip shows even when Players is longer than the picker's first eight", async () => {
    const many = Array.from({ length: 12 }, (_, i) => person(`p${i}`, `Player ${String(i).padStart(2, "0")}`));
    const f = mount("individual", many);
    api.answers.push(created("p99", "Zoe Ng"));
    await f.create("Zoe Ng");
    expect(f.selected()).toEqual(["Zoe Ng"]);
  });

  it("before Players has loaded, New player waits: a duplicate check against a half-loaded list would mint a twin", async () => {
    // Seen on the label server (2026-11-01): a tap that beat the directory's load created a second "Oluwaseun …".
    const f = mount("individual", [], null, { personsReady: false });
    expect(openButton(f).disabled, "off until Players has loaded").toBe(true);
    f.island.rerender({ ...f.props, persons: [person("p1", "Ana López")], personsReady: true } as never);
    expect(openButton(f).disabled).toBe(false);
    await f.create("ana lópez");
    expect(api.posts, "the loaded directory had them").toEqual([]);
    expect(f.selected()).toEqual(["Ana López"]);
  });

  it("a submit that reaches the handler while Players is unknown creates nothing", async () => {
    const f = mount("individual");
    f.open();
    f.island.rerender({ ...f.props, personsReady: false } as never);
    await f.panelProps().onCreate(bare("Zoe Ng"), null);
    expect(api.posts).toEqual([]);
  });

  it("adding the entrant clears New player's note with the rest of the form (it never outlives its pick)", async () => {
    const f = mount("individual");
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng");
    expect(f.note()?.text, "premise").toBe(EN["entrants.add.newPlayer.created"]!.replace("{name}", "Zoe Ng"));
    await (propsOf(f.must("entrants-add-submit")).onClick as () => Promise<void>)();
    expect(f.selected(), "premise: the form reset").toEqual([]);
    expect(f.note()).toBeNull();
  });

  it("when Players failed to load: says so with a Retry, keeps New player off, and never claims Players is empty", () => {
    const onRetryPersons = vi.fn();
    const f = mount("individual", [], null, { personsReady: false, personsFailed: true, onRetryPersons });
    expect(textOf([f.must("new-player-load-failed")])).toContain(EN["entrants.add.pairLoadFailed"]);
    expect(openButton(f).disabled, "off while Players is unknown").toBe(true);
    expect(f.island.text(), "the picker does not say Players is empty").not.toContain(EN["entrants.add.noPlayers"]);
    const retry = f.must("new-player-retry");
    expect(textOf([retry])).toBe(EN["entrants.add.newPlayer.retry"]);
    (propsOf(retry).onClick as () => void)();
    expect(onRetryPersons).toHaveBeenCalledTimes(1);
  });

  it("no load-failed line when Players loaded (the positive pair)", () => {
    const f = mount("individual");
    expect(f.byTestId("new-player-load-failed")).toBeUndefined();
    expect(openButton(f).disabled).toBe(false);
  });

  it("an untouched entrant Name fills from the new person (the form's derived name)", async () => {
    const f = mount("individual");
    api.answers.push(created("p9", "Zoe Ng"));
    await f.create("Zoe Ng");
    expect(f.entrantName()).toBe("Zoe Ng");
  });
});
