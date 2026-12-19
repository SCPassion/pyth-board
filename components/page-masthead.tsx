import type { ReactNode } from "react";

/**
 * Shared editorial masthead used to open every page (except Reserve, which
 * has its own dedicated ledger header): thin accent rule, mono eyebrow,
 * italic serif title, and an optional right-aligned meta/action slot.
 */
export function PageMasthead({
  eyebrow,
  title,
  description,
  right,
  compact = false,
}: {
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  right?: ReactNode;
  compact?: boolean;
}) {
  return (
    <header className={`relative border-b border-[rgba(232,236,244,0.08)] ${compact ? "pb-5 sm:pb-6" : "pb-10 sm:pb-12"}`}>
      <div
        aria-hidden
        className="absolute -top-1 left-0 h-px w-full"
        style={{ backgroundImage: "var(--page-masthead-rule)" }}
      />
      <div className={`flex flex-col sm:flex-row sm:items-end sm:justify-between ${compact ? "gap-3 pt-3" : "gap-6 pt-6"}`}>
        <div className={`min-w-0 ${compact ? "space-y-2" : "space-y-4"}`}>
          <p className="font-data text-[11px] uppercase tracking-[0.32em] text-[var(--page-accent)]/85">
            {eyebrow}
          </p>
          <h1 className="font-display text-3xl italic leading-tight text-[#F3F1EC] sm:text-4xl lg:text-[2.75rem]">
            {title}
          </h1>
          {description ? (
            <p className="max-w-2xl text-sm leading-relaxed text-[#A6ADBC] sm:text-base">
              {description}
            </p>
          ) : null}
        </div>

        {right ? (
          <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end">
            {right}
          </div>
        ) : null}
      </div>
    </header>
  );
}
