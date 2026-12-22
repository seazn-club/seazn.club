// The banner that asks an organisation for its name (server/usecases/org-name-note.ts): shown only to an editor, and only while the
// stored mark says the app invented the name. Real Postgres; skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { orgNameNoteFor } from "../org-name-note";

const HAS_DB = !!process.env.DATABASE_URL;

async function org(name: string, marked: boolean): Promise<string> {
  const [o] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, name_unconfirmed)
    values (${name}, ${"org-name-note-" + randomUUID().slice(0, 8)}, ${marked})
    returning id`;
  return o!.id;
}

afterAll(async () => {
  if (!HAS_DB) return;
  await sql.end({ timeout: 5 });
});

describe.skipIf(!HAS_DB)("orgNameNoteFor", () => {
  it("asks an editor while the name is the app's, with the stored name", async () => {
    const id = await org("My organization", true);
    expect(await orgNameNoteFor({ id }, true)).toEqual({ orgId: id, name: "My organization" });
  });

  it("says nothing to a viewer, and nothing once the name is chosen", async () => {
    const marked = await org("My organization", true);
    expect(await orgNameNoteFor({ id: marked }, false)).toBeNull();
    const chosen = await org("Riverside Badminton", false);
    expect(await orgNameNoteFor({ id: chosen }, true)).toBeNull();
  });
});
