import { v1 } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { deviceLinkOrg, revokeDeviceLink } from "@/server/usecases/device-links";

type Ctx = { params: Promise<{ id: string; linkId: string }> };

/** Revoke a device link (doc 13 §7): immediate 401 for the holder. */
export async function DELETE(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, linkId } = await params;
    assertUuid(id, "fixture");
    assertUuid(linkId, "device link");
    const auth = await requireOrgAuth(req, await deviceLinkOrg(id, linkId), "write");
    return revokeDeviceLink(auth, id, linkId);
  });
}
