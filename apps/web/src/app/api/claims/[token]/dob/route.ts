import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { handler } from "@/lib/http";
import { saveClaimedDob } from "@/server/usecases/person-claims";

type Ctx = { params: Promise<{ token: string }> };

const Body = z.object({ dob: z.iso.date() });

/** The date of birth a player gives right after claiming their profile, when the record has none. Session only (the claim itself signed
 *  them in), and only the account that claimed it. Fills a blank: `saved: false` when the record already had a date. */
export async function POST(req: Request, { params }: Ctx) {
  return handler(async () => {
    const { token } = await params;
    const user = await requireUser();
    const { dob } = Body.parse(await req.json());
    return saveClaimedDob(token, user.id, dob);
  });
}
