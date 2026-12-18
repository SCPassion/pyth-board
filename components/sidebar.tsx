"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ArrowUpRight, Heart } from "lucide-react";
import { TwitterIcon } from "@/components/icons/twitter-icon";
import { navItems } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";

const SupportDialog = dynamic(
  () => import("@/components/support-dialog"),
  { ssr: false }
);

interface SidebarProps {
  isMobileMenuOpen: boolean;
  onMobileMenuToggle: () => void;
}

export function Sidebar({
  isMobileMenuOpen,
  onMobileMenuToggle,
}: SidebarProps) {
  const pathname = usePathname();
  const [hasOpenedSupport, setHasOpenedSupport] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);

  const handleOpenSupport = () => {
    if (isMobileMenuOpen) {
      onMobileMenuToggle();
    }
    setHasOpenedSupport(true);
    setIsSupportOpen(true);
  };

  const isActive = (path: string) => {
    if (path === "/" && pathname === "/") return true;
    if (path !== "/" && pathname.startsWith(path)) return true;
    return false;
  };
  return (
    <>
      {/* Mobile overlay */}
      {isMobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/65 backdrop-blur-[2px] z-40"
          onClick={onMobileMenuToggle}
        />
      )}

      {/* Sidebar */}
      <div
        className={cn(
          "fixed md:relative inset-y-0 left-0 z-50 flex w-60 flex-col border-r border-white/8 bg-[#241b35] transition-transform duration-300",
          isMobileMenuOpen
            ? "translate-x-0"
            : "-translate-x-full md:translate-x-0",
        )}
      >
        <div className="flex h-full flex-col px-3 py-6 md:px-4">
          <div className="mb-8 flex items-center px-4">
            <Link href="/" aria-label="Pyth Board Home" className="inline-flex items-center">
              <Image
                src="/PythLight.svg"
                width={3285}
                height={1120}
                alt="Pyth Network"
                className="h-9 w-auto object-contain"
                priority
              />
            </Link>
          </div>

          <nav className="flex flex-col gap-3">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => onMobileMenuToggle()}
                  className={cn(
                    "group flex h-[52px] w-full items-center justify-start gap-2.5 rounded-2xl px-3.5 text-sm font-medium text-[#978fb1] transition-colors",
                    active
                      ? "bg-[#3a2d48] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                      : "hover:bg-white/5 hover:text-white",
                  )}
                  title={item.badge ? `${item.label} (${item.badge})` : item.label}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="min-w-0 truncate">{item.label}</span>
                  {item.badge ? (
                    <span
                      className={cn(
                        "ml-auto shrink-0 rounded-md border px-1.5 py-0.5 font-data text-[9px] font-medium uppercase tracking-[0.1em]",
                        active
                          ? "border-cyan-300/35 bg-cyan-300/15 text-cyan-100"
                          : "border-cyan-300/25 bg-cyan-300/10 text-cyan-200/85",
                      )}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto w-full space-y-4 md:space-y-3">
            <a
              className="flex w-full items-center justify-between rounded-2xl bg-[#342645] px-4 py-3 text-left text-white ring-1 ring-white/8 transition-colors hover:bg-[#3a2b4d]"
              href="https://staking.pyth.network/"
              target="_blank"
              rel="noopener noreferrer"
              title="Start Staking"
            >
              <span className="text-sm font-semibold">Start Staking</span>
              <ArrowUpRight className="h-4 w-4 shrink-0" />
            </a>

            <div className="flex flex-row items-center justify-between gap-2">
              <a
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#978fb1] transition-colors hover:bg-white/5 hover:text-white"
                href="https://x.com/scp_web3"
                target="_blank"
                rel="noopener noreferrer"
                title="X"
              >
                <TwitterIcon className="h-5 w-5" />
                <span className="sr-only">X</span>
              </a>

              <button
                type="button"
                onClick={handleOpenSupport}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 text-xs font-medium text-[#b8b0d0] transition-colors hover:border-cyan-300/25 hover:bg-white/[0.08] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
                title="Support Pyth Board"
              >
                <Heart
                  className="h-3.5 w-3.5 shrink-0 text-fuchsia-300/80"
                  aria-hidden="true"
                />
                <span>Support</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {hasOpenedSupport ? (
        <SupportDialog
          open={isSupportOpen}
          onOpenChange={setIsSupportOpen}
        />
      ) : null}
    </>
  );
}
