"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SupportCardContent } from "@/components/support-card-content";
import { SUPPORT_COPY } from "@/lib/support";

interface SupportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SupportDialog({ open, onOpenChange }: SupportDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-[24px] border-[rgba(232,236,244,0.16)] bg-[#151921] text-[#F3F1EC] shadow-[0_28px_70px_rgba(4,6,10,0.62)] sm:max-w-xl">
        <DialogHeader className="space-y-1.5 text-left">
          <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#E6B85C]/80">
            {SUPPORT_COPY.eyebrow}
          </p>
          <DialogTitle className="font-display text-2xl font-normal italic text-[#F3F1EC]">
            {SUPPORT_COPY.heading}
          </DialogTitle>
          <DialogDescription className="text-sm leading-6 text-[#A6ADBC]">
            {SUPPORT_COPY.body}
          </DialogDescription>
        </DialogHeader>

        <SupportCardContent variant="dialog" />

        <div className="flex items-center justify-end border-t border-[rgba(232,236,244,0.08)] pt-3">
          <Link
            href="/about#support"
            onClick={() => onOpenChange(false)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#4FD1C5] transition-colors hover:text-[#8CE6DD]"
          >
            Project disclosures
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default SupportDialog;
