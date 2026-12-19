import Image from "next/image";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { CopyAddressButton } from "@/components/copy-address-button";
import {
  SUPPORT_ACCEPTED_TOKENS,
  SUPPORT_COPY,
  SUPPORT_CREATOR_AVATAR,
  SUPPORT_CREATOR_HANDLE,
  SUPPORT_CREATOR_NAME,
  SUPPORT_CREATOR_X_URL,
  SUPPORT_QR_SRC,
  SUPPORT_SOLANA_ADDRESS,
  SUPPORT_SOLSCAN_URL,
} from "@/lib/support";
import { cn } from "@/lib/utils";

interface SupportCardContentProps {
  variant?: "page" | "dialog";
  className?: string;
}

export function SupportCardContent({
  variant = "page",
  className,
}: SupportCardContentProps) {
  const isDialog = variant === "dialog";

  return (
    <div className={cn("space-y-5", className)}>
      {/* Maintainer attribution pill — clearly separates SCPTech from Pyth entities */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2.5 rounded-full border border-[rgba(232,236,244,0.1)] bg-[#1B202A] py-1.5 pl-1.5 pr-3.5">
          <Image
            src={SUPPORT_CREATOR_AVATAR}
            alt={SUPPORT_CREATOR_NAME}
            width={28}
            height={28}
            unoptimized
            loading="lazy"
            decoding="async"
            className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-[rgba(232,236,244,0.16)]"
          />
          <div className="flex items-center gap-1.5 text-xs">
            <span className="font-semibold text-[#F3F1EC]">
              {SUPPORT_CREATOR_NAME}
            </span>
            <a
              href={SUPPORT_CREATOR_X_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#A6ADBC] transition-colors hover:text-[#4FD1C5]"
            >
              {SUPPORT_CREATOR_HANDLE}
            </a>
          </div>
        </div>

        <span className="font-data inline-flex items-center rounded-full border border-[#4FD1C5]/30 bg-[#4FD1C5]/10 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.14em] text-[#8CE6DD]">
          {SUPPORT_COPY.networkBadge}
        </span>
      </div>

      {/* Intro copy (for page variant; dialog renders its own DialogTitle/Description or concise text) */}
      {!isDialog ? (
        <div className="space-y-2.5">
          <p className="font-data text-[11px] uppercase tracking-[0.28em] text-[#E6B85C]/80">
            {SUPPORT_COPY.eyebrow}
          </p>
          <h2 className="font-display text-2xl italic leading-tight text-[#F3F1EC] sm:text-3xl">
            {SUPPORT_COPY.heading}
          </h2>
          <p className="max-w-3xl text-sm leading-7 text-[#A6ADBC] sm:text-base">
            {SUPPORT_COPY.body}
          </p>
        </div>
      ) : null}

      {/* Accepted tokens pill strip */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-[#6E7687]">Accepts:</span>
        {SUPPORT_ACCEPTED_TOKENS.map((token) => (
          <span
            key={token.symbol}
            className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(232,236,244,0.1)] bg-[#1B202A] px-2.5 py-1 text-xs font-medium text-[#F3F1EC]"
          >
            <Image
              src={token.icon}
              alt={token.alt}
              width={16}
              height={16}
              unoptimized
              loading="lazy"
              decoding="async"
              className="h-4 w-4 shrink-0 rounded-full object-contain"
            />
            {token.symbol}
          </span>
        ))}
        <span className="inline-flex items-center rounded-full border border-[rgba(232,236,244,0.1)] bg-[#1B202A] px-2.5 py-1 text-xs font-medium text-[#A6ADBC]">
          + SPL tokens
        </span>
      </div>

      {/* Address + actions + static QR */}
      <div
        className={cn(
          "flex flex-col gap-5 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#0D1014] p-4 sm:p-5",
          isDialog
            ? "sm:flex-row sm:items-center"
            : "md:flex-row md:items-center md:justify-between"
        )}
      >
        <div className="min-w-0 flex-1 space-y-3.5">
          <div className="space-y-1.5">
            <p className="font-data text-[11px] uppercase tracking-[0.18em] text-[#6E7687]">
              Solana Tip Address
            </p>
            <p className="font-data select-all break-all rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#151921] px-3.5 py-2.5 text-xs leading-relaxed text-[#F3F1EC] sm:text-sm">
              {SUPPORT_SOLANA_ADDRESS}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <CopyAddressButton address={SUPPORT_SOLANA_ADDRESS} />
            <a
              href={SUPPORT_SOLSCAN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-[rgba(232,236,244,0.12)] bg-[#1B202A] px-4 text-sm font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/35 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
            >
              Verify on Solscan
              <ExternalLink className="h-4 w-4 shrink-0 text-[#4FD1C5]" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="flex flex-col items-center gap-1.5 self-center sm:self-auto">
          <div className="shrink-0 rounded-2xl bg-white p-2 shadow-[0_12px_30px_rgba(4,6,10,0.45)]">
            <Image
              src={SUPPORT_QR_SRC}
              alt={`Solana tip address QR code for ${SUPPORT_SOLANA_ADDRESS}`}
              width={isDialog ? 128 : 148}
              height={isDialog ? 128 : 148}
              unoptimized
              loading="lazy"
              decoding="async"
              className={cn(
                "block",
                isDialog ? "h-32 w-32" : "h-[148px] w-[148px]"
              )}
            />
          </div>
          <span className="font-data text-[10px] uppercase tracking-[0.14em] text-[#6E7687]">
            Scan with Solana wallet
          </span>
        </div>
      </div>

      {/* Network warning */}
      <div className="flex items-start gap-2.5 rounded-xl border border-[#E6B85C]/25 bg-[#E6B85C]/[0.07] px-3.5 py-2.5 text-xs leading-5 text-[#F5D58E]">
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0 text-[#E6B85C]"
          aria-hidden="true"
        />
        <p>{SUPPORT_COPY.networkWarning}</p>
      </div>

      {/* Explicit non-affiliation disclosure */}
      <p className="text-xs leading-5 text-[#6E7687]">
        {SUPPORT_COPY.disclosure}
      </p>
    </div>
  );
}
