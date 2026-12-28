import {
  Activity,
  BookOpen,
  Cpu,
  Layers,
  Play,
  Rocket,
  Settings,
  Shield,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const PRIMARY_NAV: NavItem[] = [
  { label: "Get started", href: "/app/start", icon: Rocket },
  { label: "Overview", href: "/app", icon: Activity },
  { label: "Playground", href: "/app/playground", icon: Play },
  { label: "Channels", href: "/app/channels", icon: Layers },
  { label: "Agent Wallet", href: "/app/wallet", icon: Shield },
  { label: "Models", href: "/app/models", icon: Cpu },
];

export const FOOTER_NAV: NavItem[] = [
  { label: "Docs", href: "/docs", icon: BookOpen },
  { label: "Settings", href: "/app/settings", icon: Settings },
];

export function isNavActive(pathname: string, href: string): boolean {
  const cleanHref = href.split("#")[0];
  if (cleanHref === "/app") return pathname === "/app" || pathname === "/dashboard";
  return pathname === cleanHref || pathname.startsWith(`${cleanHref}/`);
}
