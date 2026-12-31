import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENT_WALLET_FACTORIES,
  InferenxClient,
  createSmartWalletViaFactory,
  defaultRpcConfig,
  fundSmartWallet,
  getAgentWalletState,
  getL1ExpertContractUrl,
  getSmartWalletTokenBalance,
  probeSmartWalletPolicy,
  updateSmartWalletPolicy,
  upgradeSmartWallet,
} from "@inferenx/sdk-client";
import {
  MAINNET_STABLECOINS,
  TESTNET_ASSETS,
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  type L1Network,
} from "@inferenx/shared";
import { Contract, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { chooseFactory } from "./factory.js";
import { colorPerStream, createPalette, paintHelp, streamSupportsColor } from "./colors.js";
import {
  defaultWalletSessionPath,
  fundViaFriendbot,
  loadWalletSession,
  resolveStellarCliIdentitySecret,
  resolveTrustedChainCli,
  saveWalletSession,
  validateStellarIdentityName,
} from "./stellar-keys.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface WalletCmdIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
}

export interface WalletCmdContext {
  subcommand: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
  network: L1Network;
  gatewayUrl: string;
  rpcUrl?: string;
  networkPassphrase?: string;
  io: WalletCmdIo;
}

function getStr(flags: Record<string, string | boolean>, key: string, fallback?: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" ? v : fallback;
}

function defaultWasmPath(): string {
  const candidates = [
    resolve(__dirname, "../../../contracts/agent-wallet/target/wasm32v1-none/release/agent_wallet.wasm"),
    resolve(process.cwd(), "contracts/agent-wallet/target/wasm32v1-none/release/agent_wallet.wasm"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0]!;
}

function resolveKeypair(
  flags: Record<string, string | boolean>,
  opts: {
    sourceFlag?: string;
    secretFlag: string;
    fileFlag: string;
    envVar: string;
    fallbackSecret?: string;
    stderr: (s: string) => void;
  },
): Keypair | null {
  if (opts.sourceFlag) {
    const src = getStr(flags, opts.sourceFlag);
    if (src) return resolveStellarCliIdentitySecret(src);
  }
  const filePath = getStr(flags, opts.fileFlag);
  if (filePath) {
    return Keypair.fromSecret(readFileSync(filePath, "utf8").trim());
  }
  const direct = getStr(flags, opts.secretFlag);
  if (direct) {
    opts.stderr(
      `[security warning] Prefer --source, ${opts.envVar}, or --${opts.fileFlag} instead of --${opts.secretFlag}.\n`,
    );
    return Keypair.fromSecret(direct);
  }
  const fallback = opts.fallbackSecret || process.env[opts.envVar] || "";
  return fallback ? Keypair.fromSecret(fallback) : null;
}

function printWalletHelp(io: WalletCmdIo): void {
  io.stdout(
    paintHelp(
      [
      "Inferenx Agent Wallet — Policy-Enforced Soroban Smart Account",
      "",
      "Usage: inferenx wallet <subcommand> [options]",
      "   or: stellar inferenx wallet <subcommand> [options]",
      "",
      "Subcommands:",
      "  deploy               Deploy a new AgentWallet smart account with daily budget & merchant allowlist",
      "                       [--daily-budget 5.0] [--max-tx 0] [--window-ledgers 17280]",
      "                       [--merchant G...] [--asset XLM|USDC] [--fund 5.0] [--source <id> | --faucet]",
      "                       The budget resets with the first payment after --window-ledgers (17280, about a day)",
      "                       Around a reset, up to twice the budget can go within a short time",
      "  status [C...]        Inspect on-chain daily budget, spent amount, approved merchants & balances",
      "  fund <C...>          Transfer XLM or SEP-41 stablecoins into the smart account (--amount <dec>)",
      "  set-budget <C...>    Owner updates the daily budget (--amount <dec>)",
      "  approve-merchant <C...> <G...>  Owner approves a new merchant address",
      "  revoke-merchant  <C...> <G...>  Owner revokes a merchant address",
      "  pause <C...>         Owner freezes agent spending immediately",
      "  unpause <C...>       Owner resumes agent spending",
      "  upgrade <C...>       Owner upgrades wallet contract WASM in-place (--wasm-hash <64-hex>)",
      "  verify-limits [C...] Simulate real on-chain attacks to prove policy rejections",
      "",
      ].join("\n"),
      createPalette(streamSupportsColor(process.stdout)),
    ),
  );
}

export async function runWalletCommand(ctx: WalletCmdContext): Promise<number> {
  const { subcommand, positionals, flags, network, gatewayUrl } = ctx;
  const io = colorPerStream(ctx.io);
  const c = createPalette();
  if (!subcommand || subcommand === "help" || flags.help) {
    printWalletHelp(io);
    return 0;
  }

  const walletSessionPath = getStr(flags, "wallet-session") ?? defaultWalletSessionPath();
  const savedWallet = loadWalletSession(walletSessionPath);
  const net = defaultRpcConfig(network, ctx.rpcUrl, ctx.networkPassphrase, `${gatewayUrl.replace(/\/+$/, "")}/v1/rpc`);

  if (subcommand === "deploy") {
    let ownerKp = resolveKeypair(flags, {
      sourceFlag: "source",
      secretFlag: "owner-secret",
      fileFlag: "owner-secret-file",
      envVar: "INFERENX_FUNDER_SECRET",
      stderr: io.stderr,
    });
    if (!ownerKp && flags.faucet && network === "testnet") {
      ownerKp = Keypair.random();
      io.stderr(`${c.step(`Funding fresh Testnet owner account ${ownerKp.publicKey()} via Friendbot...`)}\n`);
      await fundViaFriendbot(ownerKp.publicKey());
    }
    if (!ownerKp) {
      throw new Error(
        "Provide --source <stellar-identity>, --owner-secret S..., INFERENX_FUNDER_SECRET, or --faucet on testnet.",
      );
    }

    const agentKp =
      resolveKeypair(flags, {
        secretFlag: "agent-secret",
        fileFlag: "agent-secret-file",
        envVar: "INFERENX_AGENT_SECRET",
        stderr: io.stderr,
      }) ?? Keypair.random();

    const dailyBudgetDec = getStr(flags, "daily-budget", network === "mainnet" ? "0.50" : "5.0")!;
    const maxTxDec = getStr(flags, "max-tx", "0")!;
    const dailyBudgetUnits = parseDecimalToUnits(dailyBudgetDec);
    const maxTxAmountUnits = maxTxDec === "0" ? 0n : parseDecimalToUnits(maxTxDec);
    const windowLedgers = Number(getStr(flags, "window-ledgers", "17280"));

    // Resolve default Inferenx merchant, factory, and token from gateway /health when not explicitly passed
    let defaultMerchant = "";
    let gatewayFactory: string | undefined;
    let defaultToken = "";
    try {
      const client = new InferenxClient({ gatewayUrl, network, rpcUrl: net.rpcUrl });
      const health = (await client.getHealth()) as {
        gatewayRecipientPublicKey?: string;
        channelFactoryContract?: string;
        defaultAssetContract?: string;
      };
      defaultMerchant = health.gatewayRecipientPublicKey ?? "";
      gatewayFactory = health.channelFactoryContract;
      defaultToken = health.defaultAssetContract ?? "";
    } catch {
      // Allow explicit flags even if gateway is offline
    }

    const merchantsFlag = getStr(flags, "merchant") ?? getStr(flags, "merchants");
    const approvedMerchants = merchantsFlag
      ? merchantsFlag.split(",").map((s) => s.trim()).filter(Boolean)
      : defaultMerchant
        ? [defaultMerchant]
        : [];
    if (approvedMerchants.length === 0) {
      throw new Error("Could not resolve approved merchant; pass --merchant G... or --gateway <url>.");
    }

    const factoryFlag = getStr(flags, "factory");
    const approvedFactories = factoryFlag
      ? factoryFlag.split(",").map((s) => s.trim()).filter(Boolean)
      : [chooseFactory(network, gatewayFactory, undefined)].filter(Boolean);

    const assetFlag = getStr(flags, "asset", network === "mainnet" ? "USDC" : "XLM")!;
    const knownAssets = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
    const matchedAsset = knownAssets.find((a) => a.code.toUpperCase() === assetFlag.toUpperCase());
    const tokenFlag = getStr(flags, "token");
    const approvedTokens = tokenFlag
      ? tokenFlag.split(",").map((s) => s.trim()).filter(Boolean)
      : matchedAsset?.contractId
        ? [matchedAsset.contractId]
        : defaultToken
          ? [defaultToken]
          : [];
    if (approvedTokens.length === 0) {
      throw new Error("Could not resolve approved token SAC; pass --token C... or --asset XLM|USDC.");
    }

    // Default to the official deployed AgentWalletFactory v2 for 1-click deployment (no WASM upload needed);
    // pass --direct-wasm to deploy directly from a local compiled WASM instead.
    const walletFactoryId = flags["direct-wasm"]
      ? undefined
      : (getStr(flags, "wallet-factory") ?? AGENT_WALLET_FACTORIES[network]);
    let walletContractId: string;
    if (walletFactoryId) {
      io.stderr(`${c.step(`Deploying AgentWallet via AgentWalletFactory ${walletFactoryId} on Stellar ${network}...`)}\n`);
      const created = await createSmartWalletViaFactory({
        net,
        walletFactoryContractId: walletFactoryId,
        submitterKeypair: ownerKp,
        ownerPublicKey: ownerKp.publicKey(),
        agentPublicKey: agentKp.publicKey(),
        dailyBudgetUnits,
        maxTxAmountUnits,
        windowLedgers,
        approvedMerchants,
        approvedFactories,
        approvedTokens,
      });
      walletContractId = created.walletContractId;
    } else {
      const wasmPath = getStr(flags, "wasm") ?? defaultWasmPath();
      if (!existsSync(wasmPath)) {
        throw new Error(
          `AgentWallet WASM not found at ${wasmPath}. Build it first via ./contracts/scripts/build-agent-wallet.sh`,
        );
      }
      const cli = resolveTrustedChainCli();
      const fee = network === "mainnet" ? "100000" : "10000";
      io.stderr(`${c.step(`Deploying AgentWallet smart account on Stellar ${network}...`)}\n`);

      // Never pass raw S... Owner private keys on process argv (--source-account <S...>).
      // Forward named --source identity directly, or pass secret via STELLAR_ACCOUNT env var.
      const sourceFlagVal = getStr(flags, "source")?.trim();
      const useNamedIdentity = Boolean(sourceFlagVal && !/^S[A-Z2-7]{55}$/.test(sourceFlagVal));
      const deployArgs = [
        "contract",
        "deploy",
        "--wasm",
        wasmPath,
        ...(useNamedIdentity ? ["--source-account", validateStellarIdentityName(sourceFlagVal!)] : []),
        "--rpc-url",
        net.rpcUrl,
        "--network-passphrase",
        net.networkPassphrase,
        "--fee",
        fee,
        "--",
        "--owner",
        Buffer.from(ownerKp.rawPublicKey()).toString("hex"),
        "--agent",
        Buffer.from(agentKp.rawPublicKey()).toString("hex"),
        "--daily_budget",
        dailyBudgetUnits.toString(),
        "--max_tx_amount",
        maxTxAmountUnits.toString(),
        "--window_ledgers",
        String(windowLedgers),
        "--approved_merchants",
        JSON.stringify(approvedMerchants),
        "--approved_factories",
        JSON.stringify(approvedFactories),
        "--approved_tokens",
        JSON.stringify(approvedTokens),
      ];

      walletContractId = execFileSync(cli, deployArgs, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: useNamedIdentity
          ? process.env
          : { ...process.env, STELLAR_ACCOUNT: ownerKp.secret() },
      }).trim();
    }

    const contractUrl = getL1ExpertContractUrl(network, walletContractId);

    const fundDec = getStr(flags, "fund");
    let fundTxUrl = "";
    if (fundDec && Number(fundDec) > 0) {
      const fundUnits = parseDecimalToUnits(fundDec);
      io.stderr(`${c.step(`Funding AgentWallet ${walletContractId} with ${fundDec} ${assetFlag}...`)}\n`);
      const funded = await fundSmartWallet({
        net,
        funderKeypair: ownerKp,
        walletContractId,
        tokenContractId: approvedTokens[0]!,
        amountUnits: fundUnits,
      });
      fundTxUrl = funded.explorerUrl;
    }

    // Never write unrestricted ownerSecret into wallet.json.
    const backup = saveWalletSession(
      {
        walletContractId,
        network,
        gatewayUrl,
        ownerPublicKey: ownerKp.publicKey(),
        agentPublicKey: agentKp.publicKey(),
        agentSecret: agentKp.secret(),
        dailyBudgetUnits: dailyBudgetUnits.toString(),
        maxTxAmountUnits: maxTxAmountUnits.toString(),
        windowLedgers,
        approvedMerchants,
        approvedFactories,
        approvedTokens,
        contractUrl,
        updatedAt: new Date().toISOString(),
      },
      walletSessionPath,
    );

    io.stdout(`\n${c.banner(`=== AgentWallet Deployed (${network.toUpperCase()}) ===`)}\n`);
    io.stdout(`   ${c.label("Wallet ID:   ")} ${c.ok(walletContractId)}\n`);
    io.stdout(`   ${c.label("Explorer:    ")} ${c.url(contractUrl)}\n`);
    io.stdout(`   ${c.label("Owner Key:   ")} ${c.id(ownerKp.publicKey())}\n`);
    io.stdout(`   ${c.label("Agent Key:   ")} ${c.id(agentKp.publicKey())}\n`);
    io.stdout(
      `   ${c.label("Daily Budget:")} ${c.value(formatBaseUnitsToDecimal(dailyBudgetUnits))} ${c.label(`(${dailyBudgetUnits.toString()} units / ${windowLedgers} ledgers)`)}\n`,
    );
    if (maxTxAmountUnits > 0n) {
      io.stdout(
        `   ${c.label("Max Per-Tx:  ")} ${c.value(formatBaseUnitsToDecimal(maxTxAmountUnits))} ${c.label(`(${maxTxAmountUnits.toString()} units)`)}\n`,
      );
    }
    io.stdout(`   ${c.label("Merchants:   ")} ${c.id(approvedMerchants.join(", "))}\n`);
    io.stdout(`   ${c.label("Factories:   ")} ${c.id(approvedFactories.join(", ") || "(none)")}\n`);
    io.stdout(`   ${c.label("Tokens:      ")} ${c.id(approvedTokens.join(", "))}\n`);
    if (fundTxUrl) {
      io.stdout(`   ${c.label("Funded Tx:   ")} ${c.url(fundTxUrl)}\n`);
    }
    io.stdout(`   ${c.label("Saved to:    ")} ${c.id(walletSessionPath)}\n`);
    if (backup) {
      io.stdout(`   ${c.label("Earlier one: ")} ${c.label(`its agent key is in ${backup}. Use it with --wallet-session <that file>`)}\n`);
    }
    return 0;
  }

  const walletId = positionals[0] ?? getStr(flags, "wallet") ?? savedWallet?.walletContractId ?? "";
  if (!walletId) {
    throw new Error(
      "Missing wallet contract ID. Pass C... or run `inferenx wallet deploy` first.",
    );
  }

  if (subcommand === "status") {
    const state = await getAgentWalletState(net, walletId);
    const balances: Record<string, string> = {};
    for (const tokenId of state.approvedTokens) {
      try {
        const bal = await getSmartWalletTokenBalance(net, walletId, tokenId);
        balances[tokenId] = bal.toString();
      } catch {
        balances[tokenId] = "error";
      }
    }

    if (flags.json) {
      const serializedTokenBudgets = state.tokenBudgets
        ? Object.fromEntries(
            Object.entries(state.tokenBudgets).map(([tok, tb]) => [
              tok,
              {
                dailyBudgetUnits: tb.dailyBudgetUnits.toString(),
                maxTxAmountUnits: tb.maxTxAmountUnits.toString(),
                spentInWindowUnits: tb.spentInWindowUnits.toString(),
                remainingBudgetUnits: tb.remainingBudgetUnits.toString(),
              },
            ]),
          )
        : undefined;
      io.stdout(
        JSON.stringify(
          {
            ...state,
            dailyBudgetUnits: state.dailyBudgetUnits.toString(),
            maxTxAmountUnits: state.maxTxAmountUnits.toString(),
            spentInWindowUnits: state.spentInWindowUnits.toString(),
            remainingBudgetUnits: state.remainingBudgetUnits.toString(),
            ...(serializedTokenBudgets ? { tokenBudgets: serializedTokenBudgets } : {}),
            tokenBalances: balances,
          },
          null,
          2,
        ) + "\n",
      );
      return 0;
    }

    io.stdout(`\n${c.banner(`=== AgentWallet Status (${network.toUpperCase()}) ===`)}\n`);
    io.stdout(`   ${c.label("Wallet ID:         ")} ${c.ok(walletId)}\n`);
    io.stdout(`   ${c.label("Explorer:          ")} ${c.url(getL1ExpertContractUrl(network, walletId))}\n`);
    io.stdout(`   ${c.label("Status:            ")} ${state.isPaused ? c.err("PAUSED") : c.okBold("ACTIVE")}\n`);
    io.stdout(`   ${c.label("Owner:             ")} ${c.id(state.ownerPublicKey)}\n`);
    io.stdout(`   ${c.label("Agent:             ")} ${c.id(state.agentPublicKey)}\n`);
    io.stdout(
      `   ${c.label("Daily Budget:      ")} ${c.value(formatBaseUnitsToDecimal(state.dailyBudgetUnits))} ${c.label(`(${state.dailyBudgetUnits.toString()} units)`)}\n`,
    );
    io.stdout(
      `   ${c.label("Spent This Window: ")} ${c.magenta(formatBaseUnitsToDecimal(state.spentInWindowUnits))} ${c.label(`(${state.spentInWindowUnits.toString()} units)`)}\n`,
    );
    io.stdout(
      `   ${c.label("Remaining Budget:  ")} ${c.ok(formatBaseUnitsToDecimal(state.remainingBudgetUnits))} ${c.label(`(${state.remainingBudgetUnits.toString()} units)`)}\n`,
    );
    io.stdout(
      `   ${c.label("Max Per-Tx:        ")} ${c.value(state.maxTxAmountUnits > 0n ? formatBaseUnitsToDecimal(state.maxTxAmountUnits) : "unlimited (up to daily budget)")}\n`,
    );
    io.stdout(
      `   ${c.label("Window:            ")} ${c.id(`${state.windowLedgers} ledgers`)} ${c.label(`(started at ledger ${state.windowStartLedger})`)}\n`,
    );
    io.stdout(
      `   ${c.label(`Approved Merchants (${state.approvedMerchants.length}):`)} ${c.id(state.approvedMerchants.join(", ") || "none")}\n`,
    );
    io.stdout(
      `   ${c.label(`Approved Factories (${state.approvedFactories.length}):`)} ${c.id(state.approvedFactories.join(", ") || "none")}\n`,
    );
    io.stdout(`   ${c.label("Token Balances & Per-Token Budgets:")}\n`);
    for (const [tok, bal] of Object.entries(balances)) {
      const formatted = /^\d+$/.test(bal)
        ? `${c.value(formatBaseUnitsToDecimal(BigInt(bal)))} ${c.label(`(${bal} units)`)}`
        : c.warn(bal);
      const tb = state.tokenBudgets?.[tok];
      const budgetSuffix = tb
        ? ` ${c.label(`| budget=${formatBaseUnitsToDecimal(tb.dailyBudgetUnits)} spent=${formatBaseUnitsToDecimal(tb.spentInWindowUnits)} rem=${formatBaseUnitsToDecimal(tb.remainingBudgetUnits)}`)}`
        : "";
      io.stdout(`     - ${c.id(tok)}: ${formatted}${budgetSuffix}\n`);
    }
    return 0;
  }

  if (subcommand === "fund") {
    const amountDec = getStr(flags, "amount") ?? positionals[1];
    if (!amountDec) throw new Error("Provide --amount <decimal>, e.g. inferenx wallet fund C... --amount 5.0");
    const funderKp = resolveKeypair(flags, {
      sourceFlag: "source",
      secretFlag: "funder-secret",
      fileFlag: "funder-secret-file",
      envVar: "INFERENX_FUNDER_SECRET",
      stderr: io.stderr,
    });
    if (!funderKp) throw new Error("Missing funder keypair (--source, --funder-secret-file, or INFERENX_FUNDER_SECRET).");

    const assetCode = getStr(flags, "asset", network === "mainnet" ? "USDC" : "XLM")!;
    const known = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
    const matched = known.find((a) => a.code.toUpperCase() === assetCode.toUpperCase());
    const tokenId = getStr(flags, "token") ?? matched?.contractId ?? savedWallet?.approvedTokens[0] ?? "";
    if (!tokenId) throw new Error("Could not determine token contract ID; pass --token C... or --asset.");

    const amountUnits = parseDecimalToUnits(amountDec);
    const res = await fundSmartWallet({
      net,
      funderKeypair: funderKp,
      walletContractId: walletId,
      tokenContractId: tokenId,
      amountUnits,
    });
    io.stdout(
      `${c.okBold(`Funded AgentWallet ${walletId} with ${amountDec} ${assetCode}`)} ${c.label(`(+${amountUnits.toString()} units)`)}\n`,
    );
    io.stdout(`  ${c.label("Tx:")} ${c.url(res.explorerUrl)}\n`);
    return 0;
  }

  if (subcommand === "verify-limits") {
    const agentKp = resolveKeypair(flags, {
      secretFlag: "agent-secret",
      fileFlag: "agent-secret-file",
      envVar: "INFERENX_AGENT_SECRET",
      fallbackSecret: savedWallet?.agentSecret,
      stderr: io.stderr,
    });
    if (!agentKp) {
      throw new Error("Missing agent keypair (--agent-secret or saved wallet session).");
    }

    const state = await getAgentWalletState(net, walletId);
    const submitterPubKey =
      resolveKeypair(flags, {
        sourceFlag: "source",
        secretFlag: "funder-secret",
        fileFlag: "funder-secret-file",
        envVar: "INFERENX_FUNDER_SECRET",
        stderr: io.stderr,
      })?.publicKey() ?? state.ownerPublicKey;
    const tokenId = state.approvedTokens[0];
    const approvedMerchant = state.approvedMerchants[0];
    if (!tokenId || !approvedMerchant) {
      throw new Error("Wallet has no approved token or merchant configured.");
    }

    const token = new Contract(tokenId);
    const wallet = new Contract(walletId);
    // Use a real funded unapproved destination (submitter/owner if unapproved) so SAC pre-simulation succeeds
    const rogueMerchant = !state.approvedMerchants.includes(submitterPubKey)
      ? submitterPubKey
      : !state.approvedMerchants.includes(state.ownerPublicKey)
        ? state.ownerPublicKey
        : Keypair.random().publicKey();

    io.stdout(`\n${c.banner(`=== AgentWallet On-Chain __check_auth Limit Probes (${network.toUpperCase()}) ===`)}\n`);
    io.stdout(`   ${c.label("Wallet:")} ${c.id(walletId)} ${c.label("(zero-gas Soroban simulation)")}\n\n`);

    // Probe 1: Unapproved merchant transfer
    const p1 = await probeSmartWalletPolicy({
      net,
      walletContractId: walletId,
      signerKeypair: agentKp,
      submitterPublicKey: submitterPubKey,
      operation: token.call(
        "transfer",
        nativeToScVal(walletId, { type: "address" }),
        nativeToScVal(rogueMerchant, { type: "address" }),
        nativeToScVal(1000n, { type: "i128" }),
      ),
    });

    // Probe 2: Budget / per-tx overrun to an approved merchant (staying within token balance if possible)
    const tokenBalance = await getSmartWalletTokenBalance(net, walletId, tokenId).catch(() => 0n);
    const exceedsPerTx = state.maxTxAmountUnits > 0n && state.maxTxAmountUnits < tokenBalance;
    const overLimitAmount = exceedsPerTx
      ? state.maxTxAmountUnits + 10_000n
      : state.remainingBudgetUnits + 10_000n;
    const p2 = await probeSmartWalletPolicy({
      net,
      walletContractId: walletId,
      signerKeypair: agentKp,
      submitterPublicKey: submitterPubKey,
      operation: token.call(
        "transfer",
        nativeToScVal(walletId, { type: "address" }),
        nativeToScVal(approvedMerchant, { type: "address" }),
        nativeToScVal(overLimitAmount, { type: "i128" }),
      ),
    });

    // Probe 3: Agent attempts to raise its own daily budget (self-escalation)
    const p3 = await probeSmartWalletPolicy({
      net,
      walletContractId: walletId,
      signerKeypair: agentKp,
      submitterPublicKey: submitterPubKey,
      operation: wallet.call("set_daily_budget", nativeToScVal(999_999_999_000n, { type: "i128" })),
    });

    const checks = [
      {
        label: `Unapproved merchant transfer (${rogueMerchant.slice(0, 8)}...)`,
        expected: "MerchantNotApproved",
        res: p1,
      },
      {
        label: exceedsPerTx
          ? `Over per-tx limit (${formatBaseUnitsToDecimal(overLimitAmount)} > max_tx ${formatBaseUnitsToDecimal(state.maxTxAmountUnits)})`
          : `Over daily budget (${formatBaseUnitsToDecimal(overLimitAmount)} > remaining ${formatBaseUnitsToDecimal(state.remainingBudgetUnits)})`,
        expected: exceedsPerTx ? "PerTxLimitExceeded" : "DailyBudgetExceeded",
        res: p2,
      },
      {
        label: "Agent self-escalation (set_daily_budget)",
        expected: "ActionNotAllowed",
        res: p3,
      },
    ];

    let allBlocked = true;
    for (const cItem of checks) {
      const ok = !cItem.res.allowed && cItem.res.errorName === cItem.expected;
      if (!ok) allBlocked = false;
      const badge = ok ? c.okBold("PASS [BLOCKED]") : c.err("FAIL          ");
      const reason = cItem.res.allowed
        ? c.err("ALLOWED (unexpected!)")
        : c.magenta(`${cItem.res.errorName ?? "REJECTED"} (#${cItem.res.errorCode ?? "?"})`);
      io.stdout(`   ${badge}  ${c.id(cItem.label)} ${c.label("->")} ${reason}\n`);
    }
    if (allBlocked) {
      io.stdout(`\n${c.okBold("PASS: All on-chain AgentWallet guardrails verified.")}\n`);
    }

    return allBlocked ? 0 : 1;
  }

  // Owner-only admin commands (require explicit Owner credentials, never auto-loaded from wallet.json or INFERENX_FUNDER_SECRET)
  const ownerKp = resolveKeypair(flags, {
    sourceFlag: "source",
    secretFlag: "owner-secret",
    fileFlag: "owner-secret-file",
    envVar: "INFERENX_OWNER_SECRET",
    stderr: io.stderr,
  });
  if (!ownerKp) {
    throw new Error(
      "Owner keypair required for administrative actions (--source <owner-id>, --owner-secret-file, or INFERENX_OWNER_SECRET).",
    );
  }

  if (subcommand === "set-budget") {
    const amountDec = getStr(flags, "amount") ?? positionals[1];
    if (!amountDec) throw new Error("Provide --amount <decimal>.");
    const amountUnits = parseDecimalToUnits(amountDec);
    const tokenFlag = getStr(flags, "token");
    const assetFlag = getStr(flags, "asset");
    const maxTxDec = getStr(flags, "max-tx");
    const maxTxUnits = maxTxDec ? parseDecimalToUnits(maxTxDec) : 0n;

    if (tokenFlag || assetFlag) {
      const known = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
      const matched = assetFlag
        ? known.find((a) => a.code.toUpperCase() === assetFlag.toUpperCase())
        : undefined;
      const targetToken = tokenFlag ?? matched?.contractId ?? "";
      if (!targetToken) {
        throw new Error(`Could not resolve token for --asset ${assetFlag}; pass --token C...`);
      }
      const res = await updateSmartWalletPolicy({
        net,
        walletContractId: walletId,
        ownerKeypair: ownerKp,
        action: {
          type: "set_token_budget",
          token: targetToken,
          dailyBudgetUnits: amountUnits,
          maxTxAmountUnits: maxTxUnits,
        },
      });
      io.stdout(
        `${c.ok(`Per-token budget for ${assetFlag ?? targetToken} updated to ${amountDec}`)} ${c.label("· Tx:")} ${c.url(res.explorerUrl)}\n`,
      );
      return 0;
    }

    const res = await updateSmartWalletPolicy({
      net,
      walletContractId: walletId,
      ownerKeypair: ownerKp,
      action: { type: "set_daily_budget", amountUnits },
    });
    io.stdout(
        `${c.ok(`Daily budget updated to ${amountDec}`)} ${c.label("· Tx:")} ${c.url(res.explorerUrl)}\n`,
      );
    return 0;
  }

  if (subcommand === "approve-merchant" || subcommand === "revoke-merchant") {
    const merchant = positionals[1] ?? getStr(flags, "merchant");
    if (!merchant) throw new Error(`Provide merchant address: inferenx wallet ${subcommand} ${walletId} <G...>`);
    const res = await updateSmartWalletPolicy({
      net,
      walletContractId: walletId,
      ownerKeypair: ownerKp,
      action: {
        type: subcommand === "approve-merchant" ? "approve_merchant" : "revoke_merchant",
        merchant,
      },
    });
    io.stdout(
        `${c.ok(`${subcommand} ${merchant} confirmed`)} ${c.label("· Tx:")} ${c.url(res.explorerUrl)}\n`,
      );
    return 0;
  }

  if (subcommand === "pause" || subcommand === "unpause") {
    const res = await updateSmartWalletPolicy({
      net,
      walletContractId: walletId,
      ownerKeypair: ownerKp,
      action: { type: "set_paused", paused: subcommand === "pause" },
    });
    io.stdout(`${c.ok(`AgentWallet ${subcommand}d`)} ${c.label("· Tx:")} ${c.url(res.explorerUrl)}\n`);
    return 0;
  }

  if (subcommand === "upgrade") {
    const newHash = getStr(flags, "wasm-hash") ?? positionals[1];
    if (!newHash) {
      throw new Error("Provide --wasm-hash <64-char-hex>, e.g. inferenx wallet upgrade C... --wasm-hash <hex>");
    }
    const res = await upgradeSmartWallet({
      net,
      walletContractId: walletId,
      ownerKeypair: ownerKp,
      newWasmHashHex: newHash,
    });
    io.stdout(`${c.ok("AgentWallet upgraded in-place")} ${c.label("· Tx:")} ${c.url(res.explorerUrl)}\n`);
    return 0;
  }

  io.stderr(`${c.err(`Unknown wallet subcommand: ${subcommand}`)}\n`);
  printWalletHelp(io);
  return 1;
}
