// W6 Task 14c (owner option C, staff half): the organiser's match page of a stored VOID line - a double elimination's draw-dead line, two dead seats, never
// played. It says so in one sentence and offers nothing: no scoring pad, no Stream, no Match rules, no status chip (there is no match to run). A server-safe
// component (no hooks): the page hands it the words, in the viewer's locale, and the way back.
import { BackLink } from "@/components/back-link";

export function VoidLineMatch({
  title,
  backHref,
  backLabel,
  backPhoneHidden = false,
}: {
  title: string;
  backHref: string;
  backLabel: string;
  /** A member's breadcrumb already goes back below md (the console page's own rule, owner 2026-11-26): the arrow is desktop only for them. */
  backPhoneHidden?: boolean;
}) {
  return (
    <main className="mx-auto max-w-5xl px-4 py-8" data-testid="void-line-match">
      <BackLink emphasis="round" className={backPhoneHidden ? "max-md:hidden" : undefined} href={backHref} label={backLabel} />
      <section className="card mt-4 border-dashed p-5 max-md:p-3">
        <h1 className="text-lg font-semibold tracking-tight text-slate-600 max-md:text-base">{title}</h1>
      </section>
    </main>
  );
}
