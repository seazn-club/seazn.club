// The e2e realtime bridge (per-sport overlay T2, Step 0b; C1): CI's e2e job has no Realtime service, so the overlay's
// channel is carried by THIS route as server-sent events, fed by the bus tap in `broadcast()` (`lib/e2e-realtime-bus.ts`).
// The real producer, the real token route and mint, and the real hook run; only the socket is replaced.
//
//   GET    ?channel=fixture:<id>            stream that channel's messages (the client passes the token reply's
//                                           `channel`, never a topic it builds)
//   DELETE ?channel=…                      E0's cut: end every open stream on the channel, refuse new ones (answers
//                                           `{ ended }`)
//   POST   ?channel=…&restore=1            lift the cut
//
// Answers 404 unless the bridge is on (`E2E_REALTIME_BRIDGE=1`, never on Fly) — test infrastructure, never a
// production path. Framing: every message is a NAMED event (`event: <message.event>`, `data: {}`), and liveness is a
// named `heard` event every `KEEPALIVE_MS`, never an SSE comment (a line starting with `:` reaches no script). The
// stream starts with `retry: E2E_BRIDGE_RETRY_MS` and one `heard` frame, so `open` fires without waiting a keepalive.
// `Cache-Control: no-cache, no-transform`: a compressor may hold small frames (Next's streaming guide, "Compression").
import {
  cutE2eChannel,
  e2eChannelCut,
  e2eRealtimeBusActive,
  restoreE2eChannel,
  subscribeE2eBus,
} from "@/lib/e2e-realtime-bus";
import { E2E_BRIDGE_HEARD_EVENT, E2E_BRIDGE_RETRY_MS, KEEPALIVE_MS } from "@/lib/realtime-events";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });

function channelOf(req: Request): string | null {
  const all = new URL(req.url).searchParams.getAll("channel");
  return all.length === 1 && all[0]!.length > 0 ? all[0]! : null;
}

export async function GET(req: Request): Promise<Response> {
  if (!e2eRealtimeBusActive()) return notFound();
  const channel = channelOf(req);
  if (channel === null || e2eChannelCut(channel)) return notFound();
  const encoder = new TextEncoder();
  let teardown: () => void = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          end();
        }
      };
      const frame = (event: string) => write(`event: ${event}\ndata: {}\n\n`);
      const keepalive = setInterval(() => frame(E2E_BRIDGE_HEARD_EVENT), KEEPALIVE_MS);
      const unsubscribe = subscribeE2eBus(channel, (m) => frame(m.event), () => end());
      function end() {
        if (closed) return;
        closed = true;
        clearInterval(keepalive);
        unsubscribe();
        req.signal.removeEventListener("abort", end);
        try {
          controller.close();
        } catch {
          // Already closed by the reader.
        }
      }
      teardown = end;
      req.signal.addEventListener("abort", end);
      write(`retry: ${E2E_BRIDGE_RETRY_MS}\n\n`);
      frame(E2E_BRIDGE_HEARD_EVENT);
    },
    cancel() {
      teardown();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function DELETE(req: Request): Promise<Response> {
  if (!e2eRealtimeBusActive()) return notFound();
  const channel = channelOf(req);
  if (channel === null) return notFound();
  return Response.json({ ended: cutE2eChannel(channel) });
}

export async function POST(req: Request): Promise<Response> {
  if (!e2eRealtimeBusActive()) return notFound();
  const channel = channelOf(req);
  if (channel === null || new URL(req.url).searchParams.get("restore") !== "1") return notFound();
  restoreE2eChannel(channel);
  return Response.json({ restored: true });
}
