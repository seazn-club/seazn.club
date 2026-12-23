import { v1 } from "@/server/api-v1/http";
import { assertUuid } from "@/server/api-v1/auth";
import { requireThemselves } from "@/server/api-v1/themselves";
import { HttpError } from "@/lib/errors";
import { setMyPersonPhoto } from "@/server/usecases/me";

type Ctx = { params: Promise<{ id: string }> };

/** Player-owned photo (PROMPT-65 §2): same ownership + guardian rules as the
 *  consent route, a staff view refused included; storage pipeline shared with
 *  the organiser upload. The public card still shows the photo only with
 *  public_photo consent. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "person");
    const userId = await requireThemselves();
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "multipart 'file' entry required");
    return setMyPersonPhoto(userId, id, {
      contentType: file.type,
      bytes: Buffer.from(await file.arrayBuffer()),
    });
  });
}

/** Remove my photo (the card falls back to initials). */
export async function DELETE(_req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "person");
    return setMyPersonPhoto(await requireThemselves(), id, null);
  });
}
