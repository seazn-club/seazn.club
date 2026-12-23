// "Edit details" on a player's page: the shared person form opened on what is stored. What it saves is the PATCH the list's rename and
// consent switches send, and the photo route. Sport: not applicable, a person belongs to no sport.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import { EditPlayerDialog } from "@/components/v2/player-page/edit-dialog";
import { PersonForm } from "@/components/v2/person-form";
import { sql } from "@/lib/db";
import { CreatePerson, PatchPerson } from "@/server/api-v1/schemas";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createPerson, patchPerson } from "@/server/usecases/persons";

const m = vi.hoisted(() => ({ api: vi.fn(), photo: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: m.api }));
vi.mock("@/components/v2/person-form", async (original) => ({
  ...(await original<typeof import("@/components/v2/person-form")>()),
  uploadPersonPhoto: m.photo,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: m.refresh, push: vi.fn(), replace: vi.fn() }) }));

const STORED = {
  full_name: "Aisha Okafor",
  dob: "2001-02-04",
  gender: "f",
  consent: { public_name: true, public_photo: false },
};
const PERSON = { id: "p-1", ...STORED };
/** Somewhere else that keeps the same name. */
const LISTED = { name: STORED.full_name, differs: "The list has another name.", failed: "The list still has the old name." };
const PHOTO = { name: "aisha.png" } as unknown as File;

function open(over: object = {}) {
  const onClose = vi.fn();
  const island = renderIsland(EditPlayerDialog, { person: PERSON, onClose, ...over } as never);
  const form = () => propsOf(island.tree().find((el) => el.type === PersonForm)!);
  const save = (draft: object, photo: File | null = null) => (form().onSubmit as (d: object, p: File | null) => Promise<void>)({ ...STORED, ...draft }, photo);
  const error = () => island.tree().filter((el) => propsOf(el).role === "alert").map((el) => textOf([el]));
  return { island, onClose, form, save, error };
}

beforeEach(() => {
  m.api.mockReset().mockResolvedValue({});
  m.photo.mockReset().mockResolvedValue(undefined);
  m.refresh.mockReset();
});

describe("EditPlayerDialog", () => {
  it("opens on what is stored, and sends only what was changed", async () => {
    const f = open();
    expect(f.form().initial).toEqual(PERSON);
    await f.save({ dob: "2001-03-05", gender: null });
    expect(m.api.mock.calls).toEqual([["/api/v1/persons/p-1", { method: "PATCH", json: { dob: "2001-03-05", gender: null } }]]);
    expect(m.photo).not.toHaveBeenCalled();
    expect([m.refresh.mock.calls.length, f.onClose.mock.calls.length]).toEqual([1, 1]);
  });

  it("sends a name without the spaces round it, and only the consent switch that moved", async () => {
    const f = open();
    await f.save({ full_name: "  Aisha Bello ", consent: { public_name: true, public_photo: true } });
    expect(m.api.mock.lastCall![1]).toEqual({ method: "PATCH", json: { full_name: "Aisha Bello", consent: { public_photo: true } } });
    // Saved, and the dialog kept: what it compares with has both switches still.
    await f.save({ full_name: "Aisha Bello", consent: { public_name: false, public_photo: true } });
    expect(m.api.mock.lastCall![1]).toEqual({ method: "PATCH", json: { consent: { public_name: false } } });
  });

  it("nothing changed writes nothing and closes; a photo alone goes to the photo route", async () => {
    const same = open();
    await same.save({ full_name: " Aisha Okafor " });
    expect(m.api).not.toHaveBeenCalled();
    expect(same.onClose).toHaveBeenCalledTimes(1);

    const photo = open();
    await photo.save({}, PHOTO);
    expect(m.api).not.toHaveBeenCalled();
    expect(m.photo.mock.calls).toEqual([["p-1", PHOTO]]);
    expect(photo.onClose).toHaveBeenCalledTimes(1);
  });

  it("a refusal stays open and says why; the details saved before a refused photo still show on the page", async () => {
    const refused = open();
    m.api.mockRejectedValueOnce(new Error("Name is too long"));
    await refused.save({ full_name: "x" });
    expect(refused.error()).toEqual(["Name is too long"]);
    expect(refused.onClose).not.toHaveBeenCalled();

    m.refresh.mockReset();
    const photo = open();
    m.photo.mockRejectedValueOnce(new Error("Image is too large"));
    await photo.save({ gender: "x" }, PHOTO);
    expect(photo.error()).toEqual(["Image is too large"]);
    expect(photo.onClose).not.toHaveBeenCalled();
    expect(m.refresh).toHaveBeenCalledTimes(1);
  });

  it("a name kept somewhere else too is changed there after the record; refused there, the dialog stays and says so, and saving again finishes it", async () => {
    const rename = vi.fn<(name: string) => Promise<unknown>>(async () => ({}));
    const f = open({ alsoNamed: { ...LISTED, rename } });
    expect(f.island.text(), "one name, so nothing to say about it").not.toContain(LISTED.differs);
    await f.save({ dob: "2001-03-05" });
    expect(rename, "the name did not change").not.toHaveBeenCalled();
    expect(f.onClose).toHaveBeenCalledTimes(1);

    rename.mockRejectedValueOnce(new Error("official not found"));
    await f.save({ full_name: " Aisha Bello ", dob: "2001-03-05" });
    expect(m.api.mock.lastCall![1]).toEqual({ method: "PATCH", json: { full_name: "Aisha Bello" } });
    expect(rename.mock.calls).toEqual([["Aisha Bello"]]);
    expect(f.error()).toEqual(["The list still has the old name."]);
    expect(f.onClose, "not reported as saved").toHaveBeenCalledTimes(1);

    m.api.mockClear();
    await f.save({ full_name: "Aisha Bello", dob: "2001-03-05" });
    expect(m.api, "the record has it already").not.toHaveBeenCalled();
    expect(rename.mock.calls).toEqual([["Aisha Bello"], ["Aisha Bello"]]);
    expect(f.onClose).toHaveBeenCalledTimes(2);
  });

  it("opened again after that, the two names differ: it says so, and saving with nothing changed sends the name", async () => {
    const rename = vi.fn<(name: string) => Promise<unknown>>(async () => ({}));
    const f = open({ alsoNamed: { ...LISTED, name: "Aisha O.", rename } });
    expect(f.island.text()).toContain(LISTED.differs);
    await f.save({});
    expect(m.api).not.toHaveBeenCalled();
    expect(rename.mock.calls).toEqual([["Aisha Okafor"]]);
    expect([f.error(), f.onClose.mock.calls.length, m.refresh.mock.calls.length]).toEqual([[], 1, 1]);
  });

  it("a photo in the same save goes up although the name was refused, and what else was refused is said too", async () => {
    const rename = vi.fn<(name: string) => Promise<unknown>>().mockRejectedValue(new Error("official not found"));
    const f = open({ alsoNamed: { ...LISTED, rename } });
    await f.save({ full_name: "Aisha Bello" }, PHOTO);
    expect(m.photo.mock.calls).toEqual([["p-1", PHOTO]]);
    expect(f.error()).toEqual([LISTED.failed]);
    m.photo.mockRejectedValueOnce(new Error("Image is too large"));
    await f.save({ full_name: "Aisha Bello" }, PHOTO);
    expect(f.error()).toEqual([`${LISTED.failed} Image is too large`]);
    expect(f.onClose).not.toHaveBeenCalled();
  });

  it("no way of closing works while a save is on its way: a refusal still has a dialog to say it in", async () => {
    const f = open();
    let refuse!: (e: Error) => void;
    m.api.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
    // Escape, X and a tap outside are the modal's one `onClose`.
    const close = () => (propsOf(f.island.tree().find((el) => el.type === Modal)!).onClose as () => void)();
    const saving = f.save({ full_name: "x" });
    close();
    expect(f.onClose).not.toHaveBeenCalled();
    expect(f.form().busy, "the form's own Cancel is off").toBe(true);
    refuse(new Error("Name is too long"));
    await saving;
    expect(f.error()).toEqual(["Name is too long"]);
    close();
    expect(f.onClose, "nothing is on its way now").toHaveBeenCalledTimes(1);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("the two consents of a player", () => {
  it("a switch moved here leaves the other as it is stored now, not as it was when the dialog opened", async () => {
    const { auth } = await seedOrg();
    const { id } = await createPerson(auth, CreatePerson.parse({ ...STORED, consent: { public_name: true, public_photo: true } }));
    m.api.mockImplementation((_url: string, init: { json: object }) => patchPerson(auth, id, PatchPerson.parse(init.json)));
    const consentNow = async () => (await sql`select consent from persons where id = ${id}`)[0]!.consent;
    const dialog = open({ person: { ...PERSON, id, consent: { public_name: true, public_photo: true } } });
    // Meanwhile the player takes the photo back on their own page.
    await sql`update persons set consent = consent || '{"public_photo": false}' where id = ${id}`;
    await dialog.save({ consent: { public_name: false, public_photo: true } });
    expect(await consentNow()).toEqual({ public_name: false, public_photo: false });
    await patchPerson(auth, id, PatchPerson.parse({ consent: { public_photo: true } }));
    expect(await consentNow()).toEqual({ public_name: false, public_photo: true });
    await patchPerson(auth, id, PatchPerson.parse({ consent: {} }));
    expect(await consentNow(), "nothing named, nothing changed").toEqual({ public_name: false, public_photo: true });
  });
});

// No screen shows it, so nobody could see it go.
describe.skipIf(!process.env.DATABASE_URL)("the number an import or the API stored for a player", () => {
  it("is still there after their details are saved, from the form to the database", async () => {
    const { auth } = await seedOrg();
    const { id } = await createPerson(auth, CreatePerson.parse({ ...STORED, external_ref: "RSH-0412" }));
    m.api.mockImplementation((_url: string, init: { json: object }) => patchPerson(auth, id, PatchPerson.parse(init.json)));
    const [row] = await sql`select id, full_name, dob::text as dob, gender, consent, external_ref from persons where id = ${id}`;

    const dialog = renderIsland(EditPlayerDialog, { person: row, onClose: vi.fn() } as never);
    const form = renderIsland(PersonForm, propsOf(dialog.tree().find((el) => el.type === PersonForm)!) as never);
    const field = (type: string) => propsOf(form.tree().find((el) => propsOf(el).type === type)!);
    (field("date").onChange as (e: object) => void)({ target: { value: "2001-03-05" } });
    (propsOf(form.tree().find((el) => el.type === "form")!).onSubmit as (e: object) => void)({ preventDefault: () => {}, stopPropagation: () => {} });

    await vi.waitFor(() => expect(m.refresh).toHaveBeenCalled(), 20_000);
    expect(await sql`select dob::text as dob, external_ref from persons where id = ${id}`).toEqual([{ dob: "2001-03-05", external_ref: "RSH-0412" }]);
  });
});
