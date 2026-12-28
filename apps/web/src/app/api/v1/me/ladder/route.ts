import { requireUser } from "@/lib/auth";
import { v1 } from "@/server/api-v1/http";
import { myLadders } from "@/server/usecases/ladder-selfserve";

/** The caller's own ladders: the rungs, who they may challenge and why not, their open challenges and what waits on them. Session only. */
export async function GET() {
  return v1(async () => myLadders((await requireUser()).id));
}
