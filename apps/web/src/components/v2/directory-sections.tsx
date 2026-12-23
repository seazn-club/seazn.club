"use client";

// The Directory's four sections as a strip of links. The layout it sits in is not rendered again when the section changes, so the
// section on screen is read from the address.
import { usePathname } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { ScrollActiveTabIntoView } from "@/components/ui/scroll-active-tab-into-view";
import { ScrollHintX } from "@/components/ui/scroll-hint-x";
import { DIRECTORY_SECTIONS, routes } from "@/lib/routes";

export function DirectorySections({ orgSlug }: { orgSlug: string }) {
  const msg = useMsg();
  const pathname = usePathname();
  return (
    <ScrollActiveTabIntoView>
      <nav className="mb-6 border-b border-slate-200" aria-label={msg("directory.sections")}>
        <ScrollHintX label={msg("directory.sections")} className="scroll-x whitespace-nowrap">
          {/* As wide as its tabs, so the hint sees them grow. */}
          <div className="flex w-max gap-1">
            {DIRECTORY_SECTIONS.map((section) => {
              const href = routes.orgDirectory(orgSlug, section);
              const current = pathname === href;
              return (
                <Link
                  key={section}
                  href={href}
                  aria-current={current ? "page" : undefined}
                  // m5 (B4 review): each tab is a 44-px tap target (the mockup's `min-h-11`).
                  className={`flex min-h-11 items-center border-b-2 px-4 py-2 text-sm font-medium transition ${
                    current ? "border-purple-600 text-purple-700" : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {msg(`directory.tab.${section}`)}
                </Link>
              );
            })}
          </div>
        </ScrollHintX>
      </nav>
    </ScrollActiveTabIntoView>
  );
}
