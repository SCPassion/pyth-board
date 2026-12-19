"use client";

import { Card, CardContent } from "@/components/ui/card";

function PulseBlock({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-2xl bg-[#232936] ${className}`} />;
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-5">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <PulseBlock className="h-8 w-48" />
          <div className="flex items-center gap-2">
            <PulseBlock className="h-7 w-20 rounded-xl" />
            <PulseBlock className="h-7 w-24 rounded-xl" />
          </div>
        </div>

        <Card className="relative overflow-hidden rounded-[28px] border-[rgba(232,236,244,0.12)] bg-[linear-gradient(135deg,rgba(230,184,92,0.14)_0%,#151921_46%,rgba(79,209,197,0.12)_100%)] py-0 shadow-[0_28px_72px_rgba(4,6,10,0.45)]">
          <div className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-[#4FD1C5]/10 blur-2xl" />
          <div className="pointer-events-none absolute bottom-[-36px] left-10 h-28 w-28 rounded-full bg-[#E6B85C]/10 blur-2xl" />
          <CardContent className="relative p-6 sm:p-7">
            <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
              <div className="space-y-4">
                <div className="space-y-3">
                  <PulseBlock className="h-3 w-36 rounded-lg bg-[#E6B85C]/25" />
                  <PulseBlock className="h-14 w-48 rounded-3xl" />
                  <PulseBlock className="h-6 w-20 rounded-xl" />
                  <PulseBlock className="h-4 w-full max-w-md rounded-xl bg-[#1B202A]" />
                  <PulseBlock className="h-4 w-full max-w-xs rounded-xl bg-[#1B202A]" />
                </div>
                <PulseBlock className="h-11 w-44 rounded-2xl bg-[#E6B85C]/25" />
              </div>

              <div className="flex flex-col justify-center gap-3">
                {[1].map((index) => (
                  <div
                    key={index}
                    className="rounded-3xl bg-[#0D1014]/70 p-4 ring-1 ring-[rgba(232,236,244,0.08)]"
                  >
                    <PulseBlock className="mb-3 h-11 w-11 rounded-2xl bg-[#1B202A]" />
                    <PulseBlock className="h-3 w-28 rounded-lg" />
                    <PulseBlock className="mt-3 h-8 w-24 rounded-2xl" />
                    <PulseBlock className="mt-3 h-3 w-36 rounded-lg bg-[#1B202A]" />
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-5">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <PulseBlock className="h-8 w-44" />
            <PulseBlock className="mt-2 h-4 w-48 rounded-xl bg-[#1B202A]" />
          </div>
          <PulseBlock className="h-7 w-20 rounded-xl" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)] sm:col-span-2">
            <CardContent className="space-y-4 p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <PulseBlock className="h-8 w-8 rounded-xl" />
                  <PulseBlock className="h-4 w-24 rounded-xl" />
                </div>
                <PulseBlock className="h-6 w-12 rounded-xl" />
              </div>
              <PulseBlock className="h-10 w-44 rounded-2xl" />
              <div className="h-40 rounded-[24px] bg-[#0D1014]/70 p-4 ring-1 ring-[rgba(232,236,244,0.08)] sm:h-44">
                <PulseBlock className="h-full w-full rounded-[20px] border border-[rgba(232,236,244,0.06)] bg-[#1B202A]/60" />
              </div>
              <div className="flex items-center justify-between">
                <PulseBlock className="h-3 w-20 rounded-lg bg-[#1B202A]" />
                <PulseBlock className="h-3 w-28 rounded-lg bg-[#1B202A]" />
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)]">
            <CardContent className="space-y-4 p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <PulseBlock className="h-8 w-8 rounded-xl" />
                  <PulseBlock className="h-4 w-32 rounded-xl" />
                </div>
                <PulseBlock className="h-6 w-14 rounded-xl" />
              </div>
              <PulseBlock className="h-10 w-32 rounded-2xl" />
              <div className="flex h-28 items-center justify-center rounded-[22px] bg-[#0D1014]/70 ring-1 ring-[rgba(232,236,244,0.08)] sm:h-32">
                <PulseBlock className="h-16 w-16 rounded-full" />
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <PulseBlock className="h-7 w-20 rounded-xl" />
                <PulseBlock className="h-7 w-24 rounded-xl" />
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
