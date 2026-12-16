import "server-only";
// RSC-side twin of oauth.ts baseUrl(req): pages have no Request, so read the
// forwarded headers via next/headers. Same override order.
import { headers } from "next/headers";
import { configuredSiteOrigin } from "@/lib/site-origin";

export async function baseUrlFromHeaders(): Promise<string> {
  const configured = configuredSiteOrigin();
  if (configured !== null) return configured;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
