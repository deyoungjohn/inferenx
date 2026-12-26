import { ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { KpiCard } from "../../components/shell/KpiCard";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import {
  type AgentWalletBrowserState,
  type CreateAgentWalletBrowserResult,
  type GatewayAsset,
  VERIFIED_MAINNET_FACTORY,
  VERIFIED_TESTNET_FACTORY,
  createAgentWalletInBrowser,
  fetchAgentWalletStateInBrowser,
  fetchGatewayAssets,
  formatAssetAmount,
  fundAgentWalletInBrowser,
  getAgentWalletFactoryId,
  shortenAddress,
} from "../../lib/gateway";
import {
  extractWalletErrorMessage,
  isWalletUserCancellation,
  signWithChainWallet,
} from "../../lib/wallets";

function parseDecimalToUnits(raw: string): bigint | null {
  const clean = raw.trim();
  if (!/^\d+(\.\d{0,7})?$/.test(clean)) return null;
  const [whole, frac = ""] = clean.split(".");
  const padded = frac.padEnd(7, "0").slice(0, 7);
  return BigInt(whole || "0") * 10_000_000n + BigInt(padded);
}

function savedWalletStorageKey(network: string, ownerPublicKey: string): string {
  return `inferenx.agentWalletId.${network}.${ownerPublicKey}`;
}

export function AgentWalletPage() {
  const { gatewayUrl, session, health, activeNetwork, openWalletSheet } = useAppShell();

  const [assets, setAssets] = useState<GatewayAsset[]>([]);
  const [selectedAssetCode, setSelectedAssetCode] = useState<string>(
    activeNetwork === "mainnet" ? "USDC" : "XLM",
  );
  const [dailyLimitInput, setDailyLimitInput] = useState<string>(
    activeNetwork === "mainnet" ? "1.00" : "5.00",
  );
  const [maxTxInput, setMaxTxInput] = useState<string>(
    activeNetwork === "mainnet" ? "0.50" : "3.00",
  );
  const [extraMerchant, setExtraMerchant] = useState<string>("");

  const [creating, setCreating] = useState(false);
  const [createdWallet, setCreatedWallet] = useState<CreateAgentWalletBrowserResult | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [inspectId, setInspectId] = useState<string>("");
  const [manualLookupOpen, setManualLookupOpen] = useState(false);
  const [walletState, setWalletState] = useState<AgentWalletBrowserState | null>(null);
  const [loadingState, setLoadingState] = useState(false);

  const [fundAmountInput, setFundAmountInput] = useState<string>(
    activeNetwork === "mainnet" ? "1.00" : "5.00",
  );
  const [funding, setFunding] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [lastTxUrl, setLastTxUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Sync sensible per-network defaults when switching Mainnet / Testnet
  useEffect(() => {
    setSelectedAssetCode(activeNetwork === "mainnet" ? "USDC" : "XLM");
    setDailyLimitInput(activeNetwork === "mainnet" ? "1.00" : "5.00");
    setMaxTxInput(activeNetwork === "mainnet" ? "0.50" : "3.00");
    setFundAmountInput(activeNetwork === "mainnet" ? "1.00" : "5.00");
    setCreatedWallet(null);
    setWalletState(null);
    setNotice(null);
    setLastTxUrl(null);
    setError(null);
  }, [activeNetwork]);

  // Load enabled gateway assets
  useEffect(() => {
    let cancelled = false;
    async function loadAssets() {
      const list = await fetchGatewayAssets(gatewayUrl).catch(() => []);
      if (cancelled) return;
      setAssets(list);
      if (list.length > 0) {
        const preferred = activeNetwork === "mainnet" ? "USDC" : "XLM";
        const match =
          list.find((a) => a.code.toUpperCase() === preferred) ?? list[0];
        if (match) setSelectedAssetCode(match.code);
      }
    }
    void loadAssets();
    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, activeNetwork]);

  // Restore last deployed Agent Wallet ID scoped strictly to (network, connected owner)
  useEffect(() => {
    if (!session?.funderPublicKey) {
      setInspectId("");
      setWalletState(null);
      return;
    }
    try {
      const stored = sessionStorage.getItem(
        savedWalletStorageKey(activeNetwork, session.funderPublicKey),
      );
      if (stored && /^C[A-Z2-7]{55}$/.test(stored)) {
        setInspectId(stored);
        void loadWalletState(stored);
      }
    } catch {
      // ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.funderPublicKey, activeNetwork]);

  const activeAsset = useMemo(() => {
    const match = assets.find(
      (a) => a.code.toUpperCase() === selectedAssetCode.toUpperCase(),
    );
    if (match) return match;
    if (health?.defaultAssetContract) {
      return {
        code: activeNetwork === "mainnet" ? "USDC" : "XLM",
        name: activeNetwork === "mainnet" ? "USD Coin" : "Stellar Lumens",
        network: activeNetwork,
        contractId: health.defaultAssetContract,
        issuer: "",
        decimals: 7,
        allowlisted: true,
        enabled: true,
      };
    }
    return null;
  }, [assets, selectedAssetCode, health?.defaultAssetContract, activeNetwork]);

  const assetDisplayCode =
    activeAsset?.code === "NATIVE"
      ? "XLM"
      : activeAsset?.code || (activeNetwork === "mainnet" ? "USDC" : "XLM");

  async function loadWalletState(id: string) {
    const clean = id.trim();
    if (!clean) return;
    setLoadingState(true);
    setError(null);
    try {
      const state = await fetchAgentWalletStateInBrowser(clean, activeNetwork, gatewayUrl);
      setWalletState(state);
    } catch (err) {
      setWalletState(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingState(false);
    }
  }

  async function handleCopy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      setTimeout(() => setCopiedField((prev) => (prev === label ? null : prev)), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleCreateWallet() {
    if (!session?.funderPublicKey) {
      openWalletSheet();
      return;
    }
    setError(null);
    setNotice(null);
    setLastTxUrl(null);

    const dailyUnits = parseDecimalToUnits(dailyLimitInput);
    const maxTxUnits = maxTxInput.trim() === "" ? 0n : parseDecimalToUnits(maxTxInput);
    if (dailyUnits === null || dailyUnits <= 0n) {
      setError("Enter a valid positive daily spend limit (for example, 5.00).");
      return;
    }
    if (maxTxUnits === null || maxTxUnits < 0n) {
      setError("Enter a valid per-transaction cap (or 0 to use the daily limit).");
      return;
    }

    const tokenContractId = activeAsset?.contractId || health?.defaultAssetContract;
    const channelFactoryId =
      health?.channelFactoryContract ||
      (activeNetwork === "mainnet" ? VERIFIED_MAINNET_FACTORY : VERIFIED_TESTNET_FACTORY);
    const gatewayRecipient = health?.gatewayRecipientPublicKey;

    if (!tokenContractId || !gatewayRecipient) {
      setError("Gateway metadata is still loading. Please try again in a moment.");
      return;
    }

    const approvedMerchants = [gatewayRecipient];
    const extraClean = extraMerchant.trim();
    if (extraClean) {
      if (!/^[GC][A-Z2-7]{55}$/.test(extraClean)) {
        setError("Additional merchant address must be a valid 56-character Stellar address.");
        return;
      }
      if (!approvedMerchants.includes(extraClean)) {
        approvedMerchants.push(extraClean);
      }
    }

    setCreating(true);
    try {
      const result = await createAgentWalletInBrowser({
        network: activeNetwork,
        gatewayUrl,
        ownerPublicKey: session.funderPublicKey,
        ownerSecret: session.mode === "ephemeral" ? session.funderSecret : undefined,
        dailyBudgetUnits: dailyUnits,
        maxTxAmountUnits: maxTxUnits,
        windowLedgers: 17_280,
        approvedMerchants,
        approvedFactories: [channelFactoryId],
        approvedTokens: [tokenContractId],
        signTransaction: session.mode === "ephemeral" ? undefined : signWithChainWallet,
      });

      setCreatedWallet(result);
      setInspectId(result.walletContractId);
      setNotice(`Agent Wallet deployed on Stellar ${activeNetwork === "mainnet" ? "Mainnet" : "Testnet"}.`);
      setLastTxUrl(result.explorerUrl);
      try {
        sessionStorage.setItem(
          savedWalletStorageKey(activeNetwork, session.funderPublicKey),
          result.walletContractId,
        );
      } catch {
        // ignore storage errors
      }
      await loadWalletState(result.walletContractId);
    } catch (err) {
      if (isWalletUserCancellation(err)) return;
      setError(extractWalletErrorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleFundWallet() {
    if (!session?.funderPublicKey) {
      openWalletSheet();
      return;
    }
    const targetId = walletState?.walletContractId || inspectId.trim();
    const tokenId = walletState?.approvedTokens[0] || activeAsset?.contractId || "";
    if (!targetId || !tokenId) {
      setError("Load or create an Agent Wallet first.");
      return;
    }
    const units = parseDecimalToUnits(fundAmountInput);
    if (units === null || units <= 0n) {
      setError("Enter a valid positive funding amount.");
      return;
    }

    setFunding(true);
    setError(null);
    setNotice(null);
    setLastTxUrl(null);
    try {
      const res = await fundAgentWalletInBrowser({
        network: activeNetwork,
        gatewayUrl,
        funderPublicKey: session.funderPublicKey,
        funderSecret: session.mode === "ephemeral" ? session.funderSecret : undefined,
        walletContractId: targetId,
        tokenContractId: tokenId,
        amountUnits: units,
        signTransaction: session.mode === "ephemeral" ? undefined : signWithChainWallet,
      });
      setNotice(`Funded Agent Wallet with ${formatAssetAmount(units, assetDisplayCode, activeNetwork)}.`);
      setLastTxUrl(res.explorerUrl);
      await loadWalletState(targetId);
    } catch (err) {
      if (isWalletUserCancellation(err)) return;
      setError(extractWalletErrorMessage(err));
    } finally {
      setFunding(false);
    }
  }

  const explorerSegment = activeNetwork === "mainnet" ? "public" : "testnet";
  const factoryId = getAgentWalletFactoryId(activeNetwork);
  const presetAmounts = activeNetwork === "mainnet" ? ["1", "2", "5", "10"] : ["1", "5", "10", "25"];

  const primaryTokenId = walletState?.approvedTokens[0];
  const primaryTokenBudget = primaryTokenId ? walletState?.tokenBudgets[primaryTokenId] : undefined;
  const primaryTokenBalance = primaryTokenId ? walletState?.tokenBalances[primaryTokenId] : undefined;
  const primaryTokenMeta = assets.find((a) => a.contractId === primaryTokenId);
  const stateAssetCode =
    primaryTokenMeta?.code === "NATIVE"
      ? "XLM"
      : primaryTokenMeta?.code || (activeNetwork === "mainnet" ? "USDC" : "XLM");

  const cliCheckoutSnippet = createdWallet
    ? `export INFERENX_AGENT_SECRET="<paste-agent-key>"\nstellar checkout ${gatewayUrl}/v1/chat/completions \\\n  -X POST -d '{"model":"${activeNetwork === "mainnet" ? "openai/gpt-4o-mini" : "nvidia/nemotron-3.5-super-vl:free"}","stream":true,"messages":[{"role":"user","content":"Hello"}]}' \\\n  --network ${activeNetwork} --wallet ${createdWallet.walletContractId} --auto-close`
    : "";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agent Wallet"
        action={
          !session?.funderPublicKey ? (
            <button
              type="button"
              onClick={openWalletSheet}
              className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
            >
              Connect Wallet
            </button>
          ) : (
            <button
              type="button"
              onClick={() => inspectId && void loadWalletState(inspectId)}
              disabled={loadingState || !inspectId}
              className="rounded-full bg-surface-3 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
            >
              {loadingState ? "Refreshing…" : "Refresh"}
            </button>
          )
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-card border border-[#8c333a] bg-[#3b1219]/60 px-4 py-3 text-[12px] text-danger"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-[#28684a] bg-[#132d21]/60 px-4 py-3 text-[12px] text-success"
        >
          <span>{notice}</span>
          {lastTxUrl && (
            <a
              href={lastTxUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-fg underline-offset-2 hover:underline"
            >
              View transaction
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}

      {/* 1-Click Browser Smart Account Creation */}
      <SectionCard
        title="Create Policy-Limited Agent Wallet"
        subtitle={`Deploy an isolated smart account in one click via factory ${shortenAddress(factoryId, 6, 4)}. Your connected wallet stays the owner; your agent only receives a capped key.`}
        action={
          <a
            href={`https://stellar.expert/explorer/${explorerSegment}/contract/${factoryId}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-3.5 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
          >
            Factory contract
            <ExternalLink className="h-3 w-3 text-muted" />
          </a>
        }
      >
        {!session?.funderPublicKey ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <p className="text-[13px] font-medium text-fg">Connect a wallet to deploy</p>
            <p className="mt-1 max-w-md text-[12px] text-muted">
              Connect your Stellar wallet to deploy a non-custodial Agent Wallet with on-chain daily spend limits and an approved merchant allowlist.
            </p>
            <button
              type="button"
              onClick={openWalletSheet}
              className="mt-4 rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
            >
              Connect Wallet
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              {/* Asset */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-fg-secondary">
                  Settlement asset
                </label>
                <select
                  value={selectedAssetCode}
                  onChange={(e) => setSelectedAssetCode(e.target.value)}
                  className="w-full rounded-control border border-line bg-well px-3 py-2 text-[13px] text-fg focus:border-fg focus:outline-none"
                >
                  {assets.length > 0 ? (
                    assets.map((a) => (
                      <option key={a.contractId} value={a.code}>
                        {a.code === "NATIVE" ? "XLM" : a.code} — {a.name}
                      </option>
                    ))
                  ) : (
                    <option value={activeNetwork === "mainnet" ? "USDC" : "XLM"}>
                      {activeNetwork === "mainnet" ? "USDC" : "XLM"}
                    </option>
                  )}
                </select>
              </div>

              {/* Daily spend limit */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-fg-secondary">
                  Daily spend limit ({assetDisplayCode})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={dailyLimitInput}
                  onChange={(e) => setDailyLimitInput(e.target.value)}
                  placeholder="5.00"
                  className="w-full rounded-control border border-line bg-well px-3 py-2 text-[13px] tabular-nums text-fg placeholder:text-muted focus:border-fg focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {presetAmounts.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDailyLimitInput(`${preset}.00`)}
                      className="rounded-full bg-surface-3 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-fg-secondary transition-colors hover:bg-[#2d3036] hover:text-fg"
                    >
                      {preset} {assetDisplayCode}
                    </button>
                  ))}
                </div>
              </div>

              {/* Per-transaction cap */}
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-fg-secondary">
                  Per-transaction cap ({assetDisplayCode})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={maxTxInput}
                  onChange={(e) => setMaxTxInput(e.target.value)}
                  placeholder="0.50"
                  className="w-full rounded-control border border-line bg-well px-3 py-2 text-[13px] tabular-nums text-fg placeholder:text-muted focus:border-fg focus:outline-none"
                />
                <p className="text-caption mt-1.5 text-[11px] text-muted">
                  Set 0 to allow up to the remaining daily limit.
                </p>
              </div>
            </div>

            {/* Optional extra approved merchant */}
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-fg-secondary">
                Additional approved merchant (optional)
              </label>
              <input
                type="text"
                value={extraMerchant}
                onChange={(e) => setExtraMerchant(e.target.value)}
                placeholder="G... or C... (Inferenx gateway is approved automatically)"
                className="w-full rounded-control border border-line bg-well px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-fg focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-4">
              <p className="text-caption text-[11px] text-muted">
                Owner: {shortenAddress(session.funderPublicKey, 6, 4)} · Rolling 24-hour window (17,280 ledgers)
              </p>
              <button
                type="button"
                onClick={() => void handleCreateWallet()}
                disabled={creating}
                className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {creating ? "Deploying Agent Wallet…" : "Create Agent Wallet"}
              </button>
            </div>
          </div>
        )}
      </SectionCard>

      {/* One-Time Agent Key Handoff Card (shown immediately after creation) */}
      {createdWallet && (
        <SectionCard
          title="Agent Key Ready"
          subtitle="Save this policy-limited agent key once. Your owner key never leaves your browser wallet."
          action={
            <a
              href={createdWallet.contractUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-3.5 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
            >
              View on Stellar Expert
              <ExternalLink className="h-3 w-3 text-muted" />
            </a>
          }
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-control border border-line-subtle bg-well p-3">
                <p className="text-[11px] font-medium text-muted">Agent Wallet Contract</p>
                <p className="mt-1 break-all text-[12px] tabular-nums text-fg">
                  {createdWallet.walletContractId}
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopy("walletId", createdWallet.walletContractId)}
                  className="mt-2 rounded-full bg-surface-3 px-3 py-1 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
                >
                  {copiedField === "walletId" ? "Copied" : "Copy Wallet ID"}
                </button>
              </div>

              <div className="rounded-control border border-line-subtle bg-well p-3">
                <p className="text-[11px] font-medium text-muted">Hot Agent Signing Key (One-Time)</p>
                <p className="mt-1 break-all text-[12px] tabular-nums text-fg">
                  {createdWallet.agentSecret}
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopy("agentKey", createdWallet.agentSecret)}
                  className="mt-2 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
                >
                  {copiedField === "agentKey" ? "Copied" : "Copy Agent Key"}
                </button>
              </div>
            </div>

            <div className="rounded-control border border-line-subtle bg-well p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-muted">CLI Quickstart</p>
                <button
                  type="button"
                  onClick={() => void handleCopy("cli", cliCheckoutSnippet)}
                  className="rounded-full bg-surface-3 px-3 py-1 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
                >
                  {copiedField === "cli" ? "Copied" : "Copy Command"}
                </button>
              </div>
              <pre className="mt-2 overflow-x-auto text-[11px] leading-relaxed text-fg-secondary">
                {cliCheckoutSnippet}
              </pre>
            </div>
          </div>
        </SectionCard>
      )}

      {/* Inspect & Fund Active Agent Wallet */}
      <SectionCard
        title="Inspect & Fund Agent Wallet"
        subtitle={
          walletState
            ? `Smart account ${shortenAddress(walletState.walletContractId, 6, 4)} on Stellar ${activeNetwork === "mainnet" ? "Mainnet" : "Testnet"}.`
            : "Inspect any deployed Agent Wallet contract to view live spend limits and fund it from your wallet."
        }
        action={
          <button
            type="button"
            onClick={() => setManualLookupOpen((v) => !v)}
            className="rounded-full bg-surface-3 px-3.5 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
          >
            {manualLookupOpen ? "Hide lookup" : "Lookup by ID"}
          </button>
        }
      >
        {(manualLookupOpen || !walletState) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadWalletState(inspectId);
            }}
            className="flex flex-col gap-2.5 sm:flex-row"
          >
            <input
              type="text"
              value={inspectId}
              onChange={(e) => setInspectId(e.target.value)}
              placeholder="Paste any 56-character Agent Wallet contract ID (C...)"
              className="flex-1 rounded-control border border-line bg-well px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-fg focus:outline-none"
            />
            <button
              type="submit"
              disabled={loadingState || !inspectId.trim()}
              className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loadingState ? "Loading…" : "Inspect"}
            </button>
          </form>
        )}

        {walletState && (
          <div className="mt-4 space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard
                label="Wallet Balance"
                value={formatAssetAmount(primaryTokenBalance ?? 0n, stateAssetCode, activeNetwork)}
              />
              <KpiCard
                label="Daily Limit"
                value={formatAssetAmount(
                  primaryTokenBudget?.dailyBudgetUnits ?? walletState.dailyBudgetUnits,
                  stateAssetCode,
                  activeNetwork,
                )}
              />
              <KpiCard
                label="Remaining Today"
                value={formatAssetAmount(
                  primaryTokenBudget?.remainingBudgetUnits ?? walletState.remainingBudgetUnits,
                  stateAssetCode,
                  activeNetwork,
                )}
              />
              <KpiCard
                label="Status"
                value={walletState.isPaused ? "Paused" : "Active"}
              />
            </div>

            <div className="grid gap-3 text-[12px] sm:grid-cols-2">
              <div className="rounded-control border border-line-subtle bg-well p-3">
                <p className="text-[11px] font-medium text-muted">Owner Key</p>
                <p className="mt-1 break-all tabular-nums text-fg-secondary">
                  {walletState.ownerPublicKey}
                </p>
              </div>
              <div className="rounded-control border border-line-subtle bg-well p-3">
                <p className="text-[11px] font-medium text-muted">Agent Key</p>
                <p className="mt-1 break-all tabular-nums text-fg-secondary">
                  {walletState.agentPublicKey}
                </p>
              </div>
            </div>

            {/* Fund Wallet Form */}
            <div className="flex flex-col gap-3 border-t border-line-subtle pt-4 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label className="mb-1.5 block text-[12px] font-medium text-fg-secondary">
                  Fund Agent Wallet ({stateAssetCode})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={fundAmountInput}
                  onChange={(e) => setFundAmountInput(e.target.value)}
                  placeholder="1.00"
                  className="w-full rounded-control border border-line bg-well px-3 py-2 text-[13px] tabular-nums text-fg placeholder:text-muted focus:border-fg focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleFundWallet()}
                disabled={funding}
                className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {funding ? "Funding…" : "Fund Wallet"}
              </button>
            </div>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
