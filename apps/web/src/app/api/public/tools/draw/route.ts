import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { clientIp, limiterSubject } from "@/lib/client-ip";
import { handler } from "@/lib/http";
import { MUTATION_LIMIT, rateLimit } from "@/lib/rate-limit";
import { generateToolDraw } from "@/server/tools-draw";

/**
 * Stateless draw calculation endpoint for the public free tools (/tools/*).
 * Calls @seazn/engine/scheduling on the server so marketing client bundles
 * ship zero heavy engine solver code.
 */
export async function POST(req: Request) {
  return handler(async () => {
    const ip = limiterSubject(clientIp(await headers()));
    await rateLimit(`public-tool-draw:${ip}`, MUTATION_LIMIT);
    const body = await req.json().catch(() => null);
    const draw = generateToolDraw(body);
    return NextResponse.json(draw, { status: 200 });
  });
}
