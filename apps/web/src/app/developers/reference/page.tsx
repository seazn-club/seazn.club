import type { Metadata } from "next";
import { ScalarReference } from "./scalar-client";
import { SITE_HOST } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "API reference",
  description:
    `The published ${SITE_HOST} API: key-scoped operations plus the open public read API, with schemas, examples and a try-it console.`,
};

export default function ReferencePage() {
  return <ScalarReference />;
}
