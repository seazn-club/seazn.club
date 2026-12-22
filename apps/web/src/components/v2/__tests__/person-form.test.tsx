// Owner 2026-12-08: ONE person form. The Players page and the add-entrant form's New player panel both draw `PersonForm`,
// so the fields, labels, defaults and consent behaviour cannot drift apart.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import { NewPlayerDialog } from "@/components/v2/new-player-dialog";
import { PersonForm } from "@/components/v2/person-form";
import { PersonsPanel } from "@/components/v2/persons-panel";
import { PERSON_NAME_MAX } from "@/lib/person-name";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

const EN = en as unknown as Record<string, string>;

function form(extra: Record<string, unknown> = {}) {
  const onSubmit = vi.fn();
  const props = { busy: false, onSubmit, submitLabel: "Go", busyLabel: "Going", testIdPrefix: "new-player", layout: "dialog", ...extra };
  const island = renderIsland(PersonForm, props as never);
  const inputs = () => island.tree().filter((el) => el.type === "input" || el.type === "select");
  const name = () => island.tree().find((el) => propsOf(el)["data-testid"] === "new-player-name")!;
  const dob = () => inputs().find((el) => propsOf(el).type === "date")!;
  const gender = () => inputs().find((el) => el.type === "select")!;
  const boxes = () => inputs().filter((el) => propsOf(el).type === "checkbox");
  const submitButton = () => island.tree().find((el) => propsOf(el)["data-testid"] === "new-player-add")!;
  const change = (el: ReactElement, target: Record<string, unknown>) => (propsOf(el).onChange as (e: unknown) => void)({ target });
  const submit = () => {
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    const el = island.tree().find((e) => e.type === "form")!;
    (propsOf(el).onSubmit as (e: unknown) => void)(event);
    return event;
  };
  const values = () => [propsOf(name()).value, propsOf(dob()).value, propsOf(gender()).value, ...boxes().map((b) => propsOf(b).checked)];
  return { island, onSubmit, name, dob, gender, boxes, submitButton, change, submit, values };
}

describe("PersonForm: the one add-a-person form", () => {
  it("shows the Players page's fields and labels, and opens blank with both consents OFF", () => {
    const f = form();
    const text = f.island.text();
    let checked = 0;
    for (const key of ["fullName", "dob", "gender", "photo", "consentName", "consentPhoto"]) {
      expect(text, key).toContain(EN[`persons.form.${key}`]!);
      checked++;
    }
    expect(checked).toBe(6);
    expect(f.values()).toEqual(["", "", "", false, false]);
    expect(propsOf(f.name()).maxLength, "the API's own name bound").toBe(PERSON_NAME_MAX);
    expect(propsOf(f.name()).required).toBe(true);
    expect(textOf([f.submitButton()])).toBe("Go");
    expect(propsOf(f.submitButton()).disabled, "nothing typed").toBe(true);
  });

  it("opens with a name handed in (the pair picker's search text), the rest blank, and submits it as typed", () => {
    const f = form({ initialName: "Test" });
    expect(f.values(), "the name is there, nothing else is").toEqual(["Test", "", "", false, false]);
    expect(propsOf(f.submitButton()).disabled, "a name is present, so Create is on").toBe(false);
    f.submit();
    expect(f.onSubmit).toHaveBeenCalledWith(
      { full_name: "Test", dob: null, gender: null, consent: { public_name: false, public_photo: false } },
      null,
    );
  });

  it("opened on a player it holds what is stored, shows the player ID, and hands back every field", () => {
    const initial = {
      full_name: "Zoe Ng", dob: "2001-02-03", gender: "f", consent: { public_name: true, public_photo: false }, external_ref: "REF-7",
    };
    const f = form({ initial });
    const ref = () => f.island.tree().find((el) => propsOf(el)["data-testid"] === "new-player-ref");
    expect(f.values()).toEqual(["Zoe Ng", "2001-02-03", "f", true, false]);
    expect(propsOf(ref()!).value).toBe("REF-7");
    expect(f.island.text()).toContain(EN["persons.form.ref"]!);
    f.submit();
    expect(f.onSubmit).toHaveBeenLastCalledWith(initial, null);
    f.change(ref()!, { value: "  " });
    f.submit();
    expect(f.onSubmit, "emptied is no ID, not a blank one").toHaveBeenLastCalledWith({ ...initial, external_ref: null }, null);

    expect(form().island.tree().some((el) => propsOf(el)["data-testid"] === "new-player-ref"), "adding a player asks for no ID").toBe(false);
  });

  it("the gender choices read as words, the ones a player's page shows; what is stored is unchanged", () => {
    const options = form().island.tree().filter((el) => el.type === "option");
    expect(options.map((el) => [propsOf(el).value, textOf([el])])).toEqual([
      ["", "—"],
      ["m", "Male"],
      ["f", "Female"],
      ["x", "Other"],
    ]);
  });

  it("a name alone submits the defaults: no dob, no gender, nothing public", () => {
    const f = form();
    f.change(f.name(), { value: "Zoe Ng" });
    const event = f.submit();
    expect(f.onSubmit).toHaveBeenCalledWith(
      { full_name: "Zoe Ng", dob: null, gender: null, consent: { public_name: false, public_photo: false } },
      null,
    );
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation, "the submit never reaches the entry form around the panel").toHaveBeenCalled();
  });

  it("carries every field, each consent on its own", () => {
    const f = form();
    f.change(f.name(), { value: "Zoe Ng" });
    f.change(f.dob(), { value: "2001-02-03" });
    f.change(f.gender(), { value: "f" });
    f.change(f.boxes()[0]!, { checked: true });
    f.submit();
    expect(f.onSubmit).toHaveBeenCalledWith(
      { full_name: "Zoe Ng", dob: "2001-02-03", gender: "f", consent: { public_name: true, public_photo: false } },
      null,
    );
  });

  it("keeps what was typed after a submit, unless the caller asks it to clear (the Players page does)", () => {
    const kept = form();
    kept.change(kept.name(), { value: "Zoe Ng" });
    kept.submit();
    expect(kept.values()[0]).toBe("Zoe Ng");
    const cleared = form({ resetOnSubmit: true });
    cleared.change(cleared.name(), { value: "Zoe Ng" });
    cleared.change(cleared.boxes()[1]!, { checked: true });
    cleared.submit();
    expect(cleared.values()).toEqual(["", "", "", false, false]);
  });

  it("busy: the submit is off and says so", () => {
    const f = form({ busy: true });
    f.change(f.name(), { value: "Zoe Ng" });
    expect(propsOf(f.submitButton()).disabled).toBe(true);
    expect(textOf([f.submitButton()])).toBe("Going");
  });

  it("Cancel is a plain button, drawn only when the caller can be cancelled", () => {
    expect(form().island.tree().some((el) => propsOf(el)["data-testid"] === "new-player-cancel")).toBe(false);
    const onCancel = vi.fn();
    const f = form({ onCancel, cancelLabel: "Stop" });
    const cancel = f.island.tree().find((el) => propsOf(el)["data-testid"] === "new-player-cancel")!;
    expect(propsOf(cancel).type).toBe("button");
    (propsOf(cancel).onClick as () => void)();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("the Players page draws this form, and clears it after adding", () => {
    const island = renderIsland(PersonsPanel, {
      persons: [], storageBase: "", canEdit: true,
      list: { orgSlug: "riverside", query: { q: "", club: "", added: false, page: 1, per: 25 }, total: 0, pages: 1, clubs: [] },
    } as never);
    const forms = island.tree().filter((el) => el.type === PersonForm);
    expect(forms).toHaveLength(1);
    const props = propsOf(forms[0]!);
    expect([props.submitLabel, props.busyLabel, props.resetOnSubmit]).toEqual([EN["persons.form.add"], EN["persons.form.adding"], true]);
  });
});

describe("NewPlayerDialog: the panel round the form", () => {
  const mount = (note: { tone: "done" | "error"; text: string } | null = null) => {
    const onCreate = vi.fn();
    const onClose = vi.fn();
    const island = renderIsland(NewPlayerDialog, { busy: false, note, onCreate, onClose } as never);
    return { island, onCreate, onClose };
  };

  it("is the app's Modal, named New player, closing through onClose, and holds PersonForm with the name focused", () => {
    const f = mount();
    const modal = f.island.tree().find((el) => el.type === Modal)!;
    expect(propsOf(modal).title).toBe(EN["entrants.add.newPlayer.label"]);
    expect(propsOf(modal).closeLabel).toBe(EN["entrants.add.newPlayer.close"]);
    (propsOf(modal).onClose as () => void)();
    expect(f.onClose).toHaveBeenCalledTimes(1);
    const person = propsOf(f.island.tree().find((el) => el.type === PersonForm)!);
    expect(person.onSubmit).toBe(f.onCreate);
    expect(person.onCancel).toBe(f.onClose);
    expect(person.autoFocusName).toBe(true);
    expect([person.submitLabel, person.busyLabel, person.cancelLabel]).toEqual([
      EN["entrants.add.newPlayer.create"],
      EN["entrants.add.newPlayer.creating"],
      EN["entrants.add.newPlayer.cancel"],
    ]);
    expect(person.resetOnSubmit, "a refused name stays in the box").toBeFalsy();
  });

  it("hands the name it opens with to the form, and nothing when it is given none", () => {
    const named = renderIsland(NewPlayerDialog, { busy: false, note: null, onCreate: vi.fn(), onClose: vi.fn(), initialName: "Test" } as never);
    expect(propsOf(named.tree().find((el) => el.type === PersonForm)!).initialName).toBe("Test");
    expect(propsOf(mount().island.tree().find((el) => el.type === PersonForm)!).initialName, "the other kinds open blank").toBeUndefined();
  });

  it("says the note it is handed", () => {
    expect(mount().island.tree().some((el) => propsOf(el)["data-testid"] === "new-player-note" && textOf([el]) !== "")).toBe(false);
    const f = mount({ tone: "error", text: "Nope" });
    const note = f.island.tree().find((el) => propsOf(el)["data-testid"] === "new-player-note")!;
    expect([textOf([note]), propsOf(note)["data-tone"]]).toEqual(["Nope", "error"]);
  });
});
