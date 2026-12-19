"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ArrowUpRight, Download, Github, Heart } from "lucide-react";
import { TwitterIcon } from "@/components/icons/twitter-icon";
import { usePwaInstall } from "@/components/pwa-install-context";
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
  const { canInstall, installApp } = usePwaInstall();
  const [hasOpenedSupport, setHasOpenedSupport] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);

  const handleOpenSupport = () => {
    if (isMobileMenuOpen) {
      onMobileMenuToggle();
    }
    setHasOpenedSupport(true);
    setIsSupportOpen(true);
  };

  const handleInstallApp = () => {
    if (isMobileMenuOpen) {
      onMobileMenuToggle();
    }
    installApp();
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
          className="fixed inset-0 z-40 bg-[#05070A]/75 backdrop-blur-[3px] md:hidden"
          onClick={onMobileMenuToggle}
        />
      )}

      {/* Sidebar */}
      <div
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-60 flex-col border-r border-[rgba(232,236,244,0.08)] bg-[#0D1014] transition-transform duration-300 md:relative",
          isMobileMenuOpen
            ? "translate-x-0"
            : "-translate-x-full md:translate-x-0",
        )}
      >
        <div className="flex h-full flex-col px-3 py-6 md:px-4">
          <div className="mb-5 border-b border-[rgba(232,236,244,0.05)] px-2 pb-4">
            <Link
              href="/"
              aria-label="Sightline Home"
              className="inline-flex items-center gap-3 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E6B85C]"
            >
              <Image
                src="/sightline-mark.svg"
                width={36}
                height={36}
                alt=""
                className="h-9 w-9 shrink-0"
                priority
              />
              <span className="flex flex-col gap-1.5">
                <span className="font-display text-[21px] leading-none font-medium tracking-[-0.015em] text-[#F3F1EC]">
                  Sightline
                </span>
                <span className="font-data text-[9.5px] leading-none font-medium uppercase tracking-[0.18em] text-[#A6ADBC]">
                  By SCPTech
                </span>
              </span>
            </Link>
          </div>

          <div className="mb-2 flex items-center gap-2 px-3">
            <Image
              src="/pyth.svg"
              width={14}
              height={14}
              alt=""
              className="h-3.5 w-3.5 shrink-0 opacity-90"
            />
            <span className="font-data text-[10px] font-medium uppercase tracking-[0.22em] text-[#A6ADBC]">
              Pyth Network
            </span>
          </div>

          <nav aria-label="Primary navigation" className="flex flex-col gap-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => onMobileMenuToggle()}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-12 w-full items-center justify-start gap-2.5 rounded-2xl px-3.5 text-sm font-medium text-[#A6ADBC] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--page-accent)]",
                    active
                      ? "bg-[#1B202A] text-[#F3F1EC] shadow-[inset_0_0_0_1px_rgba(var(--page-accent-rgb),0.26)]"
                      : "hover:bg-[rgba(232,236,244,0.04)] hover:text-[#F3F1EC]",
                  )}
                  title={item.badge ? `${item.label} (${item.badge})` : item.label}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-2.5 left-0 top-2.5 w-[3px] rounded-r-full bg-[var(--page-accent)]"
                    />
                  ) : null}
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0 transition-colors",
                      active
                        ? "text-[var(--page-accent)]"
                        : "text-[#A6ADBC] group-hover:text-[#F3F1EC]",
                    )}
                  />
                  <span className="min-w-0 truncate">{item.label}</span>
                  {item.badge ? (
                    <span
                      className={cn(
                        "ml-auto shrink-0 rounded-md border px-1.5 py-0.5 font-data text-[9px] font-medium uppercase tracking-[0.1em]",
                        active
                          ? "border-[rgba(var(--page-accent-rgb),0.35)] bg-[rgba(var(--page-accent-rgb),0.14)] text-[var(--page-accent)]"
                          : "border-[rgba(232,236,244,0.12)] bg-[rgba(232,236,244,0.05)] text-[#A6ADBC]",
                      )}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto w-full space-y-2.5 pt-4">
            <a
              className="flex w-full items-center justify-between rounded-2xl border border-[#E6B85C]/25 bg-[#1B202A] px-4 py-3 text-left text-[#F3F1EC] transition-colors hover:border-[#E6B85C]/45 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]"
              href="https://staking.pyth.network/"
              target="_blank"
              rel="noopener noreferrer"
              title="Start Staking"
            >
              <span className="text-sm font-semibold">Start Staking</span>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-[#E6B85C]" />
            </a>

            <button
              type="button"
              onClick={handleOpenSupport}
              className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[rgba(232,236,244,0.1)] bg-[rgba(232,236,244,0.035)] px-3.5 text-xs font-medium text-[#A6ADBC] transition-colors hover:border-[#E6B85C]/40 hover:bg-[#E6B85C]/10 hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]"
              title="Support Sightline"
            >
              <Heart
                className="h-3.5 w-3.5 shrink-0 text-[#E6B85C]"
                aria-hidden="true"
              />
              <span>Support</span>
            </button>

            <div className="flex items-center justify-center gap-2.5 pt-1">
              <a
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[rgba(232,236,244,0.08)] bg-[rgba(232,236,244,0.03)] text-[#A6ADBC] transition-colors hover:border-[rgba(232,236,244,0.16)] hover:bg-[rgba(232,236,244,0.06)] hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
                href="https://x.com/scp_web3"
                target="_blank"
                rel="noopener noreferrer"
                title="X"
                aria-label="X"
              >
                <TwitterIcon className="h-4 w-4" />
                <span className="sr-only">X</span>
              </a>

              <a
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[rgba(232,236,244,0.08)] bg-[rgba(232,236,244,0.03)] text-[#A6ADBC] transition-colors hover:border-[rgba(232,236,244,0.16)] hover:bg-[rgba(232,236,244,0.06)] hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
                href="https://github.com/SCPassion/pyth-board"
                target="_blank"
                rel="noopener noreferrer"
                title="Project Repo"
                aria-label="Project Repo"
              >
                <Github className="h-4 w-4" />
                <span className="sr-only">Project Repo</span>
              </a>

              <a
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[rgba(232,236,244,0.08)] bg-[rgba(232,236,244,0.03)] transition-colors hover:border-[rgba(232,236,244,0.16)] hover:bg-[rgba(232,236,244,0.06)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
                href="https://www.scptech.xyz/"
                target="_blank"
                rel="noopener noreferrer"
                title="Built by SCPTech"
                aria-label="Built by SCPTech"
              >
                <Image
                  src="/SCP1.jpg"
                  alt="SCPTech logo"
                  width={20}
                  height={20}
                  className="h-5 w-5 rounded-full object-cover ring-1 ring-[rgba(232,236,244,0.16)]"
                />
                <span className="sr-only">Built by SCPTech</span>
              </a>

              {canInstall ? (
                <button
                  type="button"
                  onClick={handleInstallApp}
                  className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[rgba(232,236,244,0.08)] bg-[rgba(232,236,244,0.03)] text-[#A6ADBC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#4FD1C5]/10 hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
                  title="Install App"
                  aria-label="Install App"
                >
                  <Download className="h-4 w-4" />
                  <span className="sr-only">Install App</span>
                </button>
              ) : null}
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
