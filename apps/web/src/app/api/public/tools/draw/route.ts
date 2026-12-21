import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { clientIp, limiterSubject } from "@/lib/client-ip";
import { HttpError } from "@/lib/errors";
import { handler } from "@/lib/http";
import { MUTATION_LIMIT, rateLimit } from "@/lib/rate-limit";
import { readCapped } from "@/server/relay/record-body";
import { generateToolDraw } from "@/server/tools-draw";

/** The largest honest request is under 13 KB: 64 names of 60 characters (3 UTF-8 bytes each at most) and 32 sample
 *  results. Anything past this is refused before it is parsed. */
const MAX_BODY_BYTES = 16 * 1024;
/** A body under the cap can still hold thousands of bad entrants; only the first few are worth echoing. */
const MAX_ISSUES = 10;

async function readBody(req: Request): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? "");
  const raw = declared > MAX_BODY_BYTES ? null : await readCapped(req.body, MAX_BODY_BYTES);
  if (raw === null) throw new HttpError(413, `A draw request is at most ${MAX_BODY_BYTES} bytes.`);
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return null; // the schema answers 400
  }
}

/**
 * Stateless draw calculation endpoint for the public free tools (/tools/*).
 * Calls @seazn/engine/scheduling on the server so marketing client bundles
 * ship zero heavy engine solver code.
 */
export async function POST(req: Request) {
  return handler(async () => {
    const ip = limiterSubject(clientIp(await headers()));
    await rateLimit(`public-tool-draw:${ip}`, MUTATION_LIMIT);
    const body = await readBody(req);
    try {
      return NextResponse.json(generateToolDraw(body), { status: 200 });
    } catch (err) {
      if (err instanceof ZodError) throw new ZodError(err.issues.slice(0, MAX_ISSUES));
      throw err;
    }
  });
}
