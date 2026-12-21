import {
  Activity,
  BookOpen,
  Cpu,
  Layers,
  Settings,
  Terminal,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const PRIMARY_NAV: NavItem[] = [
  { label: "Overview", href: "/app", icon: Activity },
  { label: "Playground", href: "/app/playground", icon: Terminal },
  { label: "Channels", href: "/app/channels", icon: Layers },
  { label: "Models", href: "/app/models", icon: Cpu },
];

export const FOOTER_NAV: NavItem[] = [
  { label: "Docs", href: "/docs", icon: BookOpen },
  { label: "Settings", href: "/app/settings", icon: Settings },
];

export function isNavActive(pathname: string, href: string): boolean {
  if (href === "/app") return pathname === "/app" || pathname === "/dashboard";
  return pathname === href || pathname.startsWith(`${href}/`);
}
