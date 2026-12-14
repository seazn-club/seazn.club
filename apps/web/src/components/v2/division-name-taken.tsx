// A division name another live division of the competition already holds (P1 group 2): the sentence under the name
// field, with the way to that division. A create whose answer was lost finds its division through this link. A render
// function, not a component: the create builder and the settings rename draw the one sentence in place.
import Link from "@/components/ui/console-link";
import type { MessageKey } from "@/lib/messages";

export function divisionNameTaken({
  msg,
  name,
  href,
  testId,
}: {
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string;
  name: string;
  href: string;
  testId: string;
}) {
  return (
    <div id={testId} role="alert" data-testid={testId} className="mt-1.5 text-sm text-red-600">
      <p className="break-words">{msg("division.name.taken", { name })}</p>
      <Link href={href} data-testid={`${testId}-link`} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2">
        {msg("division.name.openExisting")}
      </Link>
    </div>
  );
}
