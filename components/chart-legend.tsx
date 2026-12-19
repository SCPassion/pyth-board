"use client";

export function ChartLegend({
  items,
}: {
  items: Array<{
    key: string;
    label: string;
    color: string;
    note?: string;
    active: boolean;
    onToggle?: () => void;
  }>;
}) {
  return (
    <div className="flex flex-wrap gap-2 sm:gap-x-4">
      {items.map((item) => {
        const className = [
          "flex items-center gap-2 rounded-full border px-2.5 py-1.5 text-xs transition",
          item.active
            ? "border-[rgba(232,236,244,0.16)] bg-[#1B202A] text-[#F3F1EC]"
            : "border-[rgba(232,236,244,0.06)] bg-[#151921] text-[#6E7687] opacity-70 hover:opacity-95",
        ].join(" ");
        const content = (
          <>
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: item.active ? item.color : "#6E7687" }}
              aria-hidden
            />
            <span>{item.label}</span>
            {item.note ? (
              <span className="font-data text-[10px] uppercase tracking-[0.16em] text-[#A6ADBC]">
                {item.note}
              </span>
            ) : null}
          </>
        );

        if (!item.onToggle) {
          return (
            <div key={item.key} className={className}>
              {content}
            </div>
          );
        }

        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={item.active}
            onClick={item.onToggle}
            className={className}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
