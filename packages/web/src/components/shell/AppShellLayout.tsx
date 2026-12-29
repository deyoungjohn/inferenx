import { AlertTriangle, ExternalLink, X } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import {
  type BrowserSession,
  type GatewayHealth,
  type NetworkMode,
  VERIFIED_MAINNET_FACTORY,
  VERIFIED_TESTNET_FACTORY,
  fetchChannelStatus,
  fetchGatewayHealth,
  getActiveNetwork,
  getGatewayUrl,
  loadBrowserSession,
  saveBrowserSession,
  setActiveNetwork,
} from "../../lib/gateway";
import { MobileNav, Sidebar } from "./Sidebar";
import { WalletSheet } from "./WalletSheet";

interface AppShellContextValue {
  session: BrowserSession | null;
  setSession: (session: BrowserSession | null) => void;
  openWalletSheet: () => void;
  health: GatewayHealth | null;
  gatewayUrl: string;
  activeNetwork: NetworkMode;
  switchNetwork: (next: NetworkMode) => void;
  refreshHealth: (overrideNetwork?: NetworkMode) => Promise<void>;
  channelRevision: number;
  bumpChannelRevision: () => void;
}

const AppShellContext = createContext<AppShellContextValue | null>(null);

export function useAppShell(): AppShellContextValue {
  const ctx = useContext(AppShellContext);
  if (!ctx) throw new Error("useAppShell must be used inside AppShellLayout");
  return ctx;
}

export function AppShellLayout() {
  const [activeNetwork, setActiveNetworkState] = useState<NetworkMode>(() => getActiveNetwork());
  const [session, setSessionState] = useState<BrowserSession | null>(() =>
    loadBrowserSession(getActiveNetwork()),
  );
  const [walletOpen, setWalletOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [health, setHealth] = useState<GatewayHealth | null>(null);
  const [gatewayUrl, setGatewayUrlState] = useState(() => getGatewayUrl(getActiveNetwork()));
  const [prepaidBalanceUnits, setPrepaidBalanceUnits] = useState<string | null>(null);
  const [prepaidAssetCode, setPrepaidAssetCode] = useState<string | null>(null);
  const [prepaidChannelStatus, setPrepaidChannelStatus] = useState<string | null>(null);
  const [channelRevision, setChannelRevision] = useState(0);
  const bumpChannelRevision = () => setChannelRevision((n) => n + 1);

  async function refreshHealth(overrideNetwork?: NetworkMode) {
    const net = overrideNetwork ?? activeNetwork;
    const url = getGatewayUrl(net);
    setGatewayUrlState(url);
    try {
      const h = await fetchGatewayHealth(url);
      setHealth(h);
    } catch {
      setHealth(null);
    }
  }

  function switchNetwork(next: NetworkMode) {
    if (next === activeNetwork) return;
    setActiveNetwork(next);
    setActiveNetworkState(next);
    setSessionState(loadBrowserSession(next));
    setPrepaidBalanceUnits(null);
    setPrepaidAssetCode(null);
    setPrepaidChannelStatus(null);
    setHealth(null);
    const nextUrl = getGatewayUrl(next);
    setGatewayUrlState(nextUrl);
    void refreshHealth(next);
  }

  useEffect(() => {
    void refreshHealth(activeNetwork);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!session?.channelId) {
      setPrepaidBalanceUnits(null);
      setPrepaidAssetCode(null);
      setPrepaidChannelStatus(null);
      return;
    }
    fetchChannelStatus(session.channelId, gatewayUrl)
      .then((ch) => {
        setPrepaidBalanceUnits(ch.status === "CLOSED" ? "0" : ch.balanceUnits);
        setPrepaidAssetCode(ch.assetCode === "NATIVE" ? "XLM" : (ch.assetCode ?? null));
        setPrepaidChannelStatus(ch.status ?? null);
      })
      .catch(() => {
        setPrepaidBalanceUnits(null);
        setPrepaidAssetCode(null);
        setPrepaidChannelStatus(null);
      });
  }, [session?.channelId, gatewayUrl, channelRevision]);

  function setSession(next: BrowserSession | null) {
    setSessionState(next);
    saveBrowserSession(next, activeNetwork);
    setChannelRevision((n) => n + 1);
  }

  const network = health?.network ?? activeNetwork;
  const factoryId =
    health?.channelFactoryContract ??
    (network === "mainnet" ? VERIFIED_MAINNET_FACTORY : VERIFIED_TESTNET_FACTORY);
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
        activeNetwork,
        switchNetwork,
        refreshHealth,
        channelRevision,
        bumpChannelRevision,
      }}
    >
      <div className="min-h-dvh overflow-x-clip bg-shell text-fg md:flex">
        <Sidebar
          session={session}
          network={activeNetwork}
          prepaidBalanceUnits={prepaidBalanceUnits}
          prepaidAssetCode={prepaidAssetCode}
          prepaidChannelStatus={prepaidChannelStatus}
          onSwitchNetwork={switchNetwork}
          onOpenWalletSheet={() => setWalletOpen(true)}
        />
        <div className="flex min-w-0 flex-1 flex-col md:py-2 md:pr-2">
          <MobileNav
            session={session}
            network={activeNetwork}
            prepaidBalanceUnits={prepaidBalanceUnits}
            prepaidAssetCode={prepaidAssetCode}
            prepaidChannelStatus={prepaidChannelStatus}
            onSwitchNetwork={switchNetwork}
            onOpenWalletSheet={() => setWalletOpen(true)}
          />
          <div className="flex min-w-0 flex-1 flex-col bg-bg md:rounded-[12px]">
          <main className="mx-auto w-full min-w-0 max-w-[1240px] flex-1 px-4 py-5 sm:px-6 md:px-8 md:py-7">
            {/* Compact Dismissible Contract Safety Banner */}
            {!bannerDismissed && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-control bg-well/90 px-3.5 py-2 text-[12px] text-fg-secondary">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                  <span>
                    {network === "mainnet"
                      ? "Unaudited mainnet contract — deposits are capped."
                      : "Testnet mode — only free models are enabled."}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <a
                    href={`${explorerPrefix}/contract/${factoryId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11.5px] text-fg-secondary underline-offset-2 hover:text-fg hover:underline"
                  >
                    Factory {factoryId.slice(0, 6)}…{factoryId.slice(-4)}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setBannerDismissed(true)}
                    aria-label="Dismiss notice"
                    className="text-muted transition-colors hover:text-fg"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            <Outlet />
          </main>
          </div>
        </div>

        <WalletSheet
          open={walletOpen}
          onClose={() => setWalletOpen(false)}
          session={session}
          onSessionChange={setSession}
          activeNetwork={activeNetwork}
          channelStatus={prepaidChannelStatus}
          channelAsset={prepaidAssetCode}
        />
      </div>
    </AppShellContext.Provider>
  );
}
