import {
  Menu,
  PanelLeft,
  Search,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "../../lib/cn";
import {
  type BrowserSession,
  type NetworkMode,
  formatAssetAmount,
  shortenAddress,
} from "../../lib/gateway";
import { InferenxLogo } from "../brand/InferenxLogo";
import { FOOTER_NAV, PRIMARY_NAV, type NavItem, isNavActive } from "./Nav";

interface SidebarProps {
  session: BrowserSession | null;
  network: NetworkMode;
  prepaidBalanceUnits?: string | null;
  prepaidAssetCode?: string | null;
  onSwitchNetwork: (next: NetworkMode) => void;
  onOpenWalletSheet: () => void;
}

function NetworkToggle({
  network,
  collapsed,
  onSwitchNetwork,
}: {
  network: NetworkMode;
  collapsed?: boolean;
  onSwitchNetwork: (next: NetworkMode) => void;
}) {
  if (collapsed) {
    const next: NetworkMode = network === "mainnet" ? "testnet" : "mainnet";
    return (
      <button
        type="button"
        onClick={() => onSwitchNetwork(next)}
        title={`Network: ${network === "mainnet" ? "Mainnet" : "Testnet"} (click to switch to ${next})`}
        className="mb-3 flex h-8 w-full items-center justify-center rounded-control border border-line-subtle bg-well text-[10px] font-semibold uppercase text-fg-secondary transition-colors hover:border-line hover:text-fg"
      >
        <span
          className={cn(
            "h-2 w-2 rounded-full",
            network === "mainnet" ? "bg-success" : "bg-warning",
          )}
        />
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Network selector"
      className="mb-3 grid grid-cols-2 gap-1 rounded-control border border-line-subtle bg-well p-1"
    >
      {(["mainnet", "testnet"] as const).map((mode) => {
        const active = network === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => onSwitchNetwork(mode)}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-[6px] px-2 py-1 text-[11px] font-medium transition-colors",
              active
                ? "border border-line bg-surface-2 text-fg shadow-xs"
                : "border border-transparent text-muted hover:text-fg-secondary",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                active
                  ? mode === "mainnet"
                    ? "bg-success"
                    : "bg-warning"
                  : "bg-muted/50",
              )}
            />
            {mode === "mainnet" ? "Mainnet" : "Testnet"}
          </button>
        );
      })}
    </div>
  );
}

function NavList({
  items,
  pathname,
  collapsed,
  onNavigate,
}: {
  items: NavItem[];
  pathname: string;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <ul className="space-y-0.5">
      {items.map((item) => {
        const active = isNavActive(pathname, item.href);
        const Icon = item.icon;
        return (
          <li key={item.href}>
            <Link
              to={item.href}
              onClick={onNavigate}
              title={collapsed ? item.label : undefined}
              className={cn(
                "group relative flex items-center gap-2.5 rounded-control px-2.5 py-2 text-[13px] font-medium transition-colors",
                collapsed && "justify-center px-2",
                active
                  ? "border border-line bg-surface-3 text-fg"
                  : "border border-transparent text-fg-secondary hover:bg-surface-2 hover:text-fg",
              )}
            >
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0 transition-colors",
                  active ? "text-fg" : "text-muted group-hover:text-fg",
                )}
              />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function PrepaidBalanceCard({
  session,
  network,
  prepaidBalanceUnits,
  prepaidAssetCode,
  onOpenWalletSheet,
}: {
  session: BrowserSession | null;
  network: NetworkMode;
  prepaidBalanceUnits?: string | null;
  prepaidAssetCode?: string | null;
  onOpenWalletSheet: () => void;
}) {
  const hasFunds =
    Boolean(prepaidBalanceUnits && BigInt(prepaidBalanceUnits) > 0n);
  const formatted = formatAssetAmount(prepaidBalanceUnits, prepaidAssetCode, network);

  return (
    <button
      type="button"
      onClick={onOpenWalletSheet}
      className="mt-4 w-full rounded-[12px] border border-line-subtle bg-well p-3 text-left transition-colors hover:border-line hover:bg-surface-2/60"
    >
      <p className="text-caption text-[10px] uppercase tracking-[0.06em] text-muted">
        Prepaid Balance
      </p>
      <div className="mt-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[14px] font-semibold tabular-nums text-fg">
          {formatted}
        </span>
        <span
          className={cn(
            "text-caption text-[11px]",
            hasFunds ? "text-success" : "text-muted",
          )}
        >
          {hasFunds ? "Active" : session?.channelId ? "Channel set" : "No funds"}
        </span>
      </div>
    </button>
  );
}

function WalletTrigger({
  session,
  network,
  collapsed,
  onOpenWalletSheet,
}: {
  session: BrowserSession | null;
  network: NetworkMode;
  collapsed?: boolean;
  onOpenWalletSheet: () => void;
}) {
  const connected = Boolean(session?.funderPublicKey || session?.channelId);
  const label = session?.channelId
    ? shortenAddress(session.channelId, 5, 4)
    : session?.funderPublicKey
      ? shortenAddress(session.funderPublicKey, 5, 4)
      : "Connect Wallet";

  const sublabel = connected
    ? `Stellar ${network === "mainnet" ? "Mainnet" : "Testnet"}`
    : "Stellar Wallet Kit";

  return (
    <button
      type="button"
      onClick={onOpenWalletSheet}
      title={collapsed ? label : undefined}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-control border border-line-subtle bg-well px-2.5 py-2 text-left transition-colors hover:border-line hover:bg-surface-2",
        collapsed && "justify-center px-2",
      )}
    >
      <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2">
        <Wallet className="h-3.5 w-3.5 text-fg-secondary" />
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full border border-well",
            connected ? "bg-success" : "bg-muted",
          )}
        />
      </div>
      {!collapsed && (
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-medium text-fg">{label}</p>
          <p className="text-caption truncate text-[10px] text-muted">{sublabel}</p>
        </div>
      )}
    </button>
  );
}

export function Sidebar({
  session,
  network,
  prepaidBalanceUnits,
  prepaidAssetCode,
  onSwitchNetwork,
  onOpenWalletSheet,
}: SidebarProps) {
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    try {
      const stored = localStorage.getItem("inferenx.sidebar.collapsed");
      if (stored === "1") setCollapsed(true);
    } catch {
      // ignore
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("inferenx.sidebar.collapsed", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }

  const normalized = query.trim().toLowerCase();
  const filteredPrimary = normalized
    ? PRIMARY_NAV.filter((i) => i.label.toLowerCase().includes(normalized))
    : PRIMARY_NAV;

  return (
    <aside className="hidden shrink-0 md:block">
      <div
        className={cn(
          "sticky top-0 flex h-dvh flex-col bg-shell transition-[width] duration-200",
          collapsed ? "w-[68px] px-2.5 py-4" : "w-[236px] px-3.5 py-4",
        )}
      >
        {/* Brand header */}
        <div
          className={cn(
            "flex items-center justify-between gap-2 pb-3",
            collapsed && "flex-col gap-2.5",
          )}
        >
          <Link
            to="/"
            className={cn("flex items-center gap-2.5", collapsed && "justify-center")}
          >
            <InferenxLogo size={28} />
            {!collapsed && (
              <div className="min-w-0">
                <p className="text-[14px] font-semibold leading-none tracking-[-0.015em] text-fg">
                  Inferenx
                </p>
                <p className="text-caption mt-1 text-[10px] uppercase tracking-[0.06em] text-muted">
                  MPP Gateway
                </p>
              </div>
            )}
          </Link>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="flex h-7 w-7 items-center justify-center rounded-control border border-line-subtle bg-surface-2 text-muted transition-colors hover:border-line hover:text-fg"
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Mainnet / Testnet toggle */}
        <NetworkToggle
          network={network}
          collapsed={collapsed}
          onSwitchNetwork={onSwitchNetwork}
        />

        {/* Search filter */}
        {!collapsed && (
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Jump to…"
              className="w-full rounded-control border border-line-subtle bg-well py-1.5 pr-2.5 pl-8 text-[12px] text-fg placeholder:text-muted focus:border-line focus:outline-none"
            />
          </div>
        )}

        {/* Primary nav + Prepaid Balance card */}
        <nav className="flex-1 overflow-y-auto">
          <NavList items={filteredPrimary} pathname={pathname} collapsed={collapsed} />
          {!collapsed && (
            <PrepaidBalanceCard
              session={session}
              network={network}
              prepaidBalanceUnits={prepaidBalanceUnits}
              prepaidAssetCode={prepaidAssetCode}
              onOpenWalletSheet={onOpenWalletSheet}
            />
          )}
        </nav>

        {/* Footer nav (Connect MCP, CLI & Docs, Settings) + wallet trigger */}
        <div className="mt-3 space-y-2.5 border-t border-line-subtle pt-3">
          <NavList items={FOOTER_NAV} pathname={pathname} collapsed={collapsed} />
          <WalletTrigger
            session={session}
            network={network}
            collapsed={collapsed}
            onOpenWalletSheet={onOpenWalletSheet}
          />
        </div>
      </div>
    </aside>
  );
}

export function MobileNav({
  session,
  network,
  prepaidBalanceUnits,
  prepaidAssetCode,
  onSwitchNetwork,
  onOpenWalletSheet,
}: SidebarProps) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);

  return (
    <div className="sticky top-0 z-30 border-b border-line-subtle bg-surface/95 px-4 py-2.5 backdrop-blur md:hidden">
      <div className="flex items-center justify-between gap-3">
        <Link to="/" className="flex items-center gap-2">
          <InferenxLogo size={26} />
          <span className="text-[14px] font-semibold tracking-[-0.015em] text-fg">Inferenx</span>
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSwitchNetwork(network === "mainnet" ? "testnet" : "mainnet")}
            className="inline-flex items-center gap-1.5 rounded-control border border-line-subtle bg-well px-2 py-1.5 text-[11px] font-medium text-fg-secondary"
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                network === "mainnet" ? "bg-success" : "bg-warning",
              )}
            />
            {network === "mainnet" ? "Mainnet" : "Testnet"}
          </button>
          <button
            type="button"
            onClick={onOpenWalletSheet}
            className="inline-flex items-center gap-1.5 rounded-control border border-line-subtle bg-well px-2.5 py-1.5 text-[11px] text-fg-secondary"
          >
            <Wallet className="h-3.5 w-3.5 text-fg-secondary" />
            {session?.channelId
              ? shortenAddress(session.channelId, 4, 4)
              : "Wallet"}
          </button>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            className="flex h-8 w-8 items-center justify-center rounded-control border border-line-subtle bg-surface-2 text-fg"
          >
            <Menu className="h-4 w-4" />
          </button>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex bg-black/70" onClick={() => setOpen(false)}>
          <div
            className="flex h-full w-64 flex-col border-r border-line bg-surface p-4 shadow-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4">
              <Link to="/" onClick={() => setOpen(false)} className="flex items-center gap-2">
                <InferenxLogo size={26} />
                <span className="text-[14px] font-semibold text-fg">Inferenx</span>
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close menu"
                className="flex h-7 w-7 items-center justify-center rounded-control border border-line-subtle bg-surface-2 text-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <NetworkToggle
              network={network}
              onSwitchNetwork={(next) => {
                onSwitchNetwork(next);
                setOpen(false);
              }}
            />
            <div className="flex-1 overflow-y-auto">
              <NavList items={PRIMARY_NAV} pathname={pathname} onNavigate={() => setOpen(false)} />
              <PrepaidBalanceCard
                session={session}
                network={network}
                prepaidBalanceUnits={prepaidBalanceUnits}
                prepaidAssetCode={prepaidAssetCode}
                onOpenWalletSheet={() => {
                  setOpen(false);
                  onOpenWalletSheet();
                }}
              />
            </div>
            <div className="mt-3 space-y-2.5 border-t border-line-subtle pt-3">
              <NavList items={FOOTER_NAV} pathname={pathname} onNavigate={() => setOpen(false)} />
              <WalletTrigger
                session={session}
                network={network}
                onOpenWalletSheet={() => {
                  setOpen(false);
                  onOpenWalletSheet();
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
