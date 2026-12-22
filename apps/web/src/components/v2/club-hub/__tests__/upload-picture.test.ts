// Sending a crest or a badge: what is said when it is refused. Sport: not applicable.
import { afterEach, expect, it, vi } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { t } from "@/lib/i18n-runtime";
import { uploadPicture } from "../upload-picture";

afterEach(() => vi.unstubAllGlobals());

const refusal = (answer: Response, dict: object = en) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer));
  return uploadPicture("/api/v1/teams/t-1/logo", new FormData(), (key, vars) => t(dict as Record<string, string>, key, vars)).then(() => "sent", (e: Error) => e.message);
};

it("a refusal without a reason, as a proxy gives for a picture that is too large, is said in the language of the page", async () => {
  const said = [];
  for (const dict of [en, es, fr, nl]) said.push(await refusal(new Response("<html>413</html>", { status: 413 }), dict));
  expect(said).toEqual(["Upload failed (413)", "Error al subir (413)", "Échec du téléversement (413)", "Uploaden mislukt (413)"]);
});

it("a refusal with a reason gives that reason, and a picture that was taken is none", async () => {
  expect(await refusal(Response.json({ ok: false, error: { code: "TOO_LARGE", message: "logo exceeds 2 MB" } }, { status: 413 }), fr)).toBe("logo exceeds 2 MB");
  expect(await refusal(Response.json({ ok: true, data: {} }))).toBe("sent");
});
