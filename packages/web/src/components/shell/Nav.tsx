import {
  Activity,
  BookOpen,
  Cpu,
  Layers,
  Play,
  Settings,
  Shield,
  Zap,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const PRIMARY_NAV: NavItem[] = [
  { label: "Overview", href: "/app", icon: Activity },
  { label: "Playground", href: "/app/playground", icon: Play },
  { label: "Channels", href: "/app/channels", icon: Layers },
  { label: "Agent Wallet", href: "/app/wallet", icon: Shield },
  { label: "Models", href: "/app/models", icon: Cpu },
];

export const FOOTER_NAV: NavItem[] = [
  { label: "Connect MCP", href: "/docs#agents", icon: Zap },
  { label: "CLI & Docs", href: "/docs", icon: BookOpen },
  { label: "Settings", href: "/app/settings", icon: Settings },
];

export function isNavActive(pathname: string, href: string): boolean {
  const cleanHref = href.split("#")[0];
  if (cleanHref === "/app") return pathname === "/app" || pathname === "/dashboard";
  if (cleanHref === "/docs") return pathname === "/docs" && !href.includes("#");
  return pathname === cleanHref || pathname.startsWith(`${cleanHref}/`);
}
