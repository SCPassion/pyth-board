import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BriefcaseBusiness,
  Building2,
  Info,
  LayoutDashboard,
  Wallet,
  TrendingUp,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: string;
}

export const navItems: NavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/wallets", label: "Wallets", icon: Wallet },
  { href: "/reserve", label: "DAO Reserve", icon: Building2 },
  { href: "/revenue", label: "Protocol Revenue", icon: BriefcaseBusiness },
  { href: "/growth", label: "Growth", icon: TrendingUp },
  { href: "/activity", label: "Trading Activity", icon: Activity },
  { href: "/about", label: "About", icon: Info },
];
