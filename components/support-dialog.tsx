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
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-[26px] border-white/10 bg-[#241b35] text-white shadow-[0_28px_70px_rgba(9,5,20,0.55)] sm:max-w-xl">
        <DialogHeader className="space-y-1.5 text-left">
          <p className="font-data text-[11px] uppercase tracking-[0.26em] text-cyan-300/70">
            {SUPPORT_COPY.eyebrow}
          </p>
          <DialogTitle className="font-display text-2xl italic font-normal text-white">
            {SUPPORT_COPY.heading}
          </DialogTitle>
          <DialogDescription className="text-sm leading-6 text-[#c7c0d8]">
            {SUPPORT_COPY.body}
          </DialogDescription>
        </DialogHeader>

        <SupportCardContent variant="dialog" />

        <div className="flex items-center justify-end border-t border-white/8 pt-3">
          <Link
            href="/about#support"
            onClick={() => onOpenChange(false)}
            className="inline-flex items-center gap-1 text-xs font-medium text-cyan-200 transition-colors hover:text-cyan-100"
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
