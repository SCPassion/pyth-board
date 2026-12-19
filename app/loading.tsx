function PulseBlock({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-2xl bg-[rgba(232,236,244,0.06)] ${className}`} />;
}

export default function Loading() {
  return (
    <div className="space-y-5 p-4 sm:p-6">
      <section className="relative overflow-hidden rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[var(--page-hero-bg)] px-6 py-7 shadow-[0_28px_70px_rgba(4,6,10,0.42)] sm:px-8">
        <div className="pointer-events-none absolute -right-8 top-4 h-32 w-32 rounded-full bg-[#E6B85C]/10 blur-3xl" />
        <div className="pointer-events-none absolute bottom-[-24px] right-[20%] h-20 w-20 rounded-full bg-[#4FD1C5]/10 blur-2xl" />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-3">
            <PulseBlock className="h-3 w-32 rounded-lg bg-[rgba(232,236,244,0.08)]" />
            <PulseBlock className="h-12 w-72 max-w-full rounded-2xl bg-[rgba(232,236,244,0.1)]" />
            <PulseBlock className="h-4 w-80 max-w-full rounded-xl bg-[rgba(232,236,244,0.07)]" />
          </div>
          <PulseBlock className="h-7 w-28 rounded-xl bg-[rgba(232,236,244,0.08)]" />
        </div>
      </section>

      <section className="rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-5 shadow-[0_20px_50px_rgba(4,6,10,0.36)] sm:p-6">
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <PulseBlock className="h-8 w-48" />
              <PulseBlock className="h-4 w-64 rounded-xl" />
            </div>
            <PulseBlock className="h-7 w-20 rounded-xl" />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-[24px] border border-[rgba(232,236,244,0.08)] bg-[#1B202A]/80 p-5 lg:col-span-2">
              <PulseBlock className="h-5 w-28 rounded-xl" />
              <PulseBlock className="mt-4 h-10 w-44 rounded-2xl" />
              <PulseBlock className="mt-4 h-40 w-full rounded-[20px]" />
            </div>
            <div className="rounded-[24px] border border-[rgba(232,236,244,0.08)] bg-[#1B202A]/80 p-5">
              <PulseBlock className="h-5 w-36 rounded-xl" />
              <PulseBlock className="mt-4 h-10 w-28 rounded-2xl" />
              <PulseBlock className="mt-4 h-28 w-full rounded-[20px]" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
