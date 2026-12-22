import "server-only";
import { notFound } from "next/navigation";
import { HttpError } from "@/lib/errors";

/** A page's read of one record: not this organisation's, no such one, or gone while the page was being read, there is no such page. */
export const absentIsNotFound = (err: unknown): never => {
  if (err instanceof HttpError && err.status === 404) notFound();
  throw err;
};
