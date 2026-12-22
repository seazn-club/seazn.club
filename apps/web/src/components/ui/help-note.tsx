"use client";

// A tip (config/tips.ts) as a line of its own that opens in place. For a page whose controls must all be easy to hit with a thumb: `<Tip>`
// is a small round button inside a sentence, this is a full-height row.
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { TIPS, type TipId } from "@/config/tips";
import { helpUrl } from "@/lib/help";
import { useMsg } from "@/components/i18n/dict-provider";

export function HelpNote({ id, className = "" }: { id: TipId; className?: string }) {
  const msg = useMsg();
  const href = helpUrl(TIPS[id].helpSlug);
  return (
    <details className={`group max-w-2xl text-sm text-slate-600 ${className}`}>
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium text-purple-700 hover:text-purple-900 [&::-webkit-details-marker]:hidden">
        {msg(`tips.${id}.title`)}
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 transition group-open:rotate-180" />
      </summary>
      <p className="leading-relaxed">{msg(`tips.${id}.body`)}</p>
      {href && (
        <Link href={href} className="inline-flex min-h-11 items-center font-medium text-purple-700 underline underline-offset-2 hover:text-purple-900">
          {msg("tips.learnMore")}
        </Link>
      )}
    </details>
  );
}
