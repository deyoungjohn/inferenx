import { AlertTriangle, ExternalLink } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import {
  type BrowserSession,
  type GatewayHealth,
  VERIFIED_TESTNET_FACTORY,
  fetchChannelStatus,
  fetchGatewayHealth,
  getGatewayUrl,
  loadBrowserSession,
  saveBrowserSession,
} from "../../lib/gateway";
import { MobileNav, Sidebar } from "./Sidebar";
import { WalletSheet } from "./WalletSheet";

interface AppShellContextValue {
  session: BrowserSession | null;
  setSession: (session: BrowserSession | null) => void;
  openWalletSheet: () => void;
  health: GatewayHealth | null;
  gatewayUrl: string;
  refreshHealth: () => Promise<void>;
}

const AppShellContext = createContext<AppShellContextValue | null>(null);

export function useAppShell(): AppShellContextValue {
  const ctx = useContext(AppShellContext);
  if (!ctx) throw new Error("useAppShell must be used inside AppShellLayout");
  return ctx;
}

export function AppShellLayout() {
  const [session, setSessionState] = useState<BrowserSession | null>(() => loadBrowserSession());
  const [walletOpen, setWalletOpen] = useState(false);
  const [health, setHealth] = useState<GatewayHealth | null>(null);
  const [gatewayUrl, setGatewayUrlState] = useState(() => getGatewayUrl());
  const [prepaidBalanceStroops, setPrepaidBalanceStroops] = useState<string | null>(null);

  async function refreshHealth() {
    const url = getGatewayUrl();
    setGatewayUrlState(url);
    try {
      const h = await fetchGatewayHealth(url);
      setHealth(h);
    } catch {
      setHealth(null);
    }
  }

  useEffect(() => {
    void refreshHealth();
  }, []);

  useEffect(() => {
    if (!session?.channelId) {
      setPrepaidBalanceStroops(null);
      return;
    }
    fetchChannelStatus(session.channelId, gatewayUrl)
      .then((ch) => setPrepaidBalanceStroops(ch.balanceStroops))
      .catch(() => setPrepaidBalanceStroops(null));
  }, [session?.channelId, gatewayUrl]);

  function setSession(next: BrowserSession | null) {
    setSessionState(next);
    saveBrowserSession(next);
  }

  const network = health?.network ?? session?.network ?? "testnet";
  const factoryId = health?.channelFactoryContract ?? VERIFIED_TESTNET_FACTORY;
  const explorerPrefix =
    network === "mainnet"
      ? "https://stellar.expert/explorer/public"
      : "https://stellar.expert/explorer/testnet";

  return (
    <AppShellContext.Provider
      value={{
        session,
        setSession,
        openWalletSheet: () => setWalletOpen(true),
        health,
        gatewayUrl,
        refreshHealth,
      }}
    >
      <div className="min-h-dvh overflow-x-clip bg-bg text-fg md:flex">
        <Sidebar
          session={session}
          network={network}
          prepaidBalanceStroops={prepaidBalanceStroops}
          onOpenWalletSheet={() => setWalletOpen(true)}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <MobileNav
            session={session}
            network={network}
            prepaidBalanceStroops={prepaidBalanceStroops}
            onOpenWalletSheet={() => setWalletOpen(true)}
          />
          <main className="mx-auto w-full min-w-0 max-w-[1280px] flex-1 px-4 py-5 sm:px-6 md:px-7 md:py-6">
            {/* Unaudited Contract Safety Banner */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-control border border-line-subtle bg-well/90 px-3.5 py-2 text-[12px] text-fg-secondary">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                <span>
                  <strong className="font-medium text-fg">Unaudited Soroban Channel:</strong>{" "}
                  <code className="font-mono text-[11px]">one-way-channel</code> is unaudited.
                  Deposits are capped per channel; use small balances.
                </span>
              </div>
              <a
                href={`${explorerPrefix}/contract/${factoryId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-link underline-offset-2 hover:underline"
              >
                Factory {factoryId.slice(0, 6)}…{factoryId.slice(-4)}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <Outlet />
          </main>
        </div>

        <WalletSheet
          open={walletOpen}
          onClose={() => setWalletOpen(false)}
          session={session}
          onSessionChange={setSession}
        />
      </div>
    </AppShellContext.Provider>
  );
}
