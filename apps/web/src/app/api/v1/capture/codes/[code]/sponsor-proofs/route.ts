import { captureBearer, captureJson, capturePhoneRoute } from "@/server/api-v1/capture-http";
import { postSponsorProof } from "@/server/sponsors/phone-proofs";

type Ctx = { params: Promise<{ code: string }> };

/** The phone's sponsor proof (sponsor airtime spec 2026-11-30 §6.2, capture-sponsor-proof.v1): ONE proof per request that a
 *  sponsor card was in its video. Bearer `tok` only — no cookie, no API key (NEVER_KEY_ROUTES); served by the record rule,
 *  so a proof held offline is still taken within the code's tail. 201 `{result: stored}`, 200 `{result: resent}` (the
 *  first proof for a card stands); every refusal is the contract's `{code, message}` with `$defs.statuses`' status; every
 *  answer `private, no-store`. Rate: 240 an hour per code, in a bucket of its own. The checks, their order and the storage
 *  live in `postSponsorProof`. */
export async function POST(req: Request, { params }: Ctx) {
  const { code } = await params;
  return capturePhoneRoute(req, code, "sponsor-proofs", async () => {
    const tok = captureBearer(req);
    const out = await postSponsorProof(code, tok, req, new Date());
    return captureJson(out.status, out.body);
  });
}
