//! # Inferenx Agent Wallet
//!
//! A policy-enforced Soroban Smart Account (`CustomAccountInterface`) that lets an autonomous AI
//! agent pay over **MPP** (`one-way-channel` Factory `open` + `top_up` + unilateral `close_start`/`refund`)
//! and **x402 / MPP charge** (direct SEP-41 `token::transfer`) strictly within on-chain
//! **per-token daily budgets** (see `DEFAULT_WINDOW_LEDGERS`), optional **per-transaction ceilings**, **bounded channel
//! refund waiting periods**, **approved merchant allowlist**, **approved token allowlist**, and
//! **approved channel factory allowlist**.
//!
//! ## Authority Model
//! - **Owner (`Ed25519` public key):** Unrestricted administrative authority over this smart account.
//!   Can adjust budgets, approve/revoke merchants, factories, and tokens, rotate or pause the agent
//!   key, initiate 2-step ownership transfer (`propose_owner` / `accept_owner`), upgrade contract
//!   WASM, and sweep funds back out of the wallet.
//! - **Agent (`Ed25519` public key, strictly distinct from Owner):** Constrained inside
//!   [`AgentWallet::__check_auth`]:
//!   - Cannot invoke administrative methods on the smart account itself.
//!   - Cannot deploy arbitrary contracts or call unapproved contracts.
//!   - Can authorize `Factory::open` ONLY on an approved factory, for an approved token, funded by
//!     this wallet, targeting an approved merchant, with `0 < refund_waiting_period <= max_refund_waiting_period`,
//!     within remaining per-token daily and per-tx limits.
//!   - Can authorize `Channel::top_up` ONLY on channels opened by this wallet whose merchant and
//!     token are still approved, within remaining per-token daily and per-tx limits.
//!   - Can authorize `Channel::close_start` and `Channel::refund` on channels opened by this wallet
//!     (reclaiming unspent funds back into this wallet without consuming budget).
//!   - Can authorize SEP-41 `token::transfer` (x402 / MPP charge) ONLY on an approved token, from
//!     this wallet, directly to an approved merchant, within remaining per-token daily and per-tx limits.

#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    symbol_short,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Symbol, TryFromVal, Vec,
};

/// Ledgers after which the next spend resets a token's budget: ~1 day at 5s each. Up to 2x around a reset.
pub const DEFAULT_WINDOW_LEDGERS: u32 = 17_280;
/// Default maximum refund waiting period for MPP channels (~7 days at 5s/ledger).
pub const DEFAULT_MAX_REFUND_WAITING_PERIOD: u32 = 120_960;
/// Hard protocol safety ceiling for refund waiting period (~30 days at 5s/ledger).
pub const HARD_MAX_REFUND_WAITING_PERIOD: u32 = 518_400;

const INSTANCE_BUMP_THRESHOLD: u32 = 17_280;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days
const PERSISTENT_BUMP_THRESHOLD: u32 = 17_280;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400; // ~30 days

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum WalletError {
    UnauthorizedSigner = 1,
    WalletPaused = 2,
    ActionNotAllowed = 3,
    MerchantNotApproved = 4,
    TokenNotApproved = 5,
    FactoryNotApproved = 6,
    DailyBudgetExceeded = 7,
    PerTxLimitExceeded = 8,
    InvalidArguments = 9,
    InvalidAmount = 10,
    AmountOverflow = 11,
    InvalidWindow = 12,
    ChannelNotOwned = 13,
    RefundWaitTooLong = 14,
    InvalidKey = 15,
    NoPendingOwner = 16,
    MultiTokenPolicyRequired = 17,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletSignature {
    pub public_key: BytesN<32>,
    pub signature: BytesN<64>,
}

/// Per-channel metadata persisted for every `one-way-channel` opened by this smart account.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnedChannelInfo {
    pub merchant: Address,
    pub token: Address,
}

/// Independent per-token rolling budget state to prevent multi-token unit confusion.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenPolicy {
    pub daily_budget: i128,
    pub max_tx_amount: i128,
    pub window_start: u32,
    pub spent_in_window: i128,
}

/// Mirrors `channel-factory`'s salt preimage (`ScVal::Vec([from, salt])`) so this smart account
/// deterministically tracks every `one-way-channel` contract deployed on its behalf.
#[contracttype]
struct DeploymentSaltPreimage(Address, BytesN<32>);

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Owner,
    PendingOwner,
    Agent,
    DailyBudget,
    MaxTxAmount,
    WindowLedgers,
    WindowStartLedger,
    SpentInWindow,
    MaxRefundWaitingPeriod,
    Paused,
    ApprovedMerchants,
    ApprovedFactories,
    ApprovedTokens,
    TokenPolicy(Address),
    OwnedChannel(Address),
    OwnedChannelV2(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BudgetSpend {
    pub token: Address,
    pub amount: i128,
    pub spent_in_window: i128,
    pub daily_budget: i128,
    pub window_start: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyUpdated {
    pub field: Symbol,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnerProposed {
    pub pending_owner: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnerUpdated {
    pub new_owner: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractUpgraded {
    pub new_wasm_hash: BytesN<32>,
}

#[contract]
pub struct AgentWallet;

#[contractimpl]
impl AgentWallet {
    /// Initializes a policy-enforced smart account for an autonomous AI agent.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: &Env,
        owner: BytesN<32>,
        agent: BytesN<32>,
        daily_budget: i128,
        max_tx_amount: i128,
        window_ledgers: u32,
        approved_merchants: Vec<Address>,
        approved_factories: Vec<Address>,
        approved_tokens: Vec<Address>,
    ) -> Result<(), WalletError> {
        if is_zero_key(&owner) || is_zero_key(&agent) || owner == agent {
            return Err(WalletError::InvalidKey);
        }
        if daily_budget < 0 || max_tx_amount < 0 {
            return Err(WalletError::InvalidAmount);
        }
        let effective_window = if window_ledgers == 0 {
            DEFAULT_WINDOW_LEDGERS
        } else {
            window_ledgers
        };
        let current_ledger = env.ledger().sequence();
        let dedup_tokens = dedup_addresses(env, approved_tokens);

        let store = env.storage().instance();
        store.set(&DataKey::Owner, &owner);
        store.set(&DataKey::Agent, &agent);
        store.set(&DataKey::DailyBudget, &daily_budget);
        store.set(&DataKey::MaxTxAmount, &max_tx_amount);
        store.set(&DataKey::WindowLedgers, &effective_window);
        store.set(&DataKey::WindowStartLedger, &current_ledger);
        store.set(&DataKey::SpentInWindow, &0i128);
        store.set(
            &DataKey::MaxRefundWaitingPeriod,
            &DEFAULT_MAX_REFUND_WAITING_PERIOD,
        );
        store.set(&DataKey::Paused, &false);
        store.set(
            &DataKey::ApprovedMerchants,
            &dedup_addresses(env, approved_merchants),
        );
        store.set(
            &DataKey::ApprovedFactories,
            &dedup_addresses(env, approved_factories),
        );
        store.set(&DataKey::ApprovedTokens, &dedup_tokens);

        for token in dedup_tokens.iter() {
            store.set(
                &DataKey::TokenPolicy(token),
                &TokenPolicy {
                    daily_budget,
                    max_tx_amount,
                    window_start: current_ledger,
                    spent_in_window: 0,
                },
            );
        }

        store.extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Read-only Policy & Budget Getters
    // -------------------------------------------------------------------------

    pub fn owner(env: &Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::Owner).unwrap()
    }

    pub fn pending_owner(env: &Env) -> Option<BytesN<32>> {
        env.storage().instance().get(&DataKey::PendingOwner)
    }

    pub fn version(_env: &Env) -> u32 {
        2
    }

    pub fn agent(env: &Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::Agent).unwrap()
    }

    pub fn daily_budget(env: &Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::DailyBudget)
            .unwrap_or(0)
    }

    pub fn max_tx_amount(env: &Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::MaxTxAmount)
            .unwrap_or(0)
    }

    pub fn window_ledgers(env: &Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::WindowLedgers)
            .unwrap_or(DEFAULT_WINDOW_LEDGERS)
    }

    pub fn window_start_ledger(env: &Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::WindowStartLedger)
            .unwrap_or(0)
    }

    pub fn max_refund_waiting_period(env: &Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::MaxRefundWaitingPeriod)
            .unwrap_or(DEFAULT_MAX_REFUND_WAITING_PERIOD)
    }

    /// Returns amount spent in the currently active rolling window (0 if window has already elapsed).
    /// For single-token wallets, reflects that token's exact rolling window spend.
    pub fn spent_in_window(env: &Env) -> i128 {
        let tokens = Self::approved_tokens(env);
        if tokens.len() == 1 {
            return Self::token_spent_in_window(env, tokens.get(0).unwrap());
        }
        let current = env.ledger().sequence();
        let start = Self::window_start_ledger(env);
        let window = Self::window_ledgers(env);
        if current.saturating_sub(start) >= window {
            return 0;
        }
        env.storage()
            .instance()
            .get(&DataKey::SpentInWindow)
            .unwrap_or(0)
    }

    /// Returns remaining spendable budget for the current rolling window.
    /// For single-token wallets, reflects that token's exact remaining budget.
    pub fn remaining_budget(env: &Env) -> i128 {
        let tokens = Self::approved_tokens(env);
        if tokens.len() == 1 {
            return Self::token_remaining_budget(env, tokens.get(0).unwrap());
        }
        let budget = Self::daily_budget(env);
        let spent = Self::spent_in_window(env);
        if budget > spent {
            budget - spent
        } else {
            0
        }
    }

    pub fn token_daily_budget(env: &Env, token: Address) -> i128 {
        load_token_policy(env, &token).daily_budget
    }

    pub fn token_max_tx_amount(env: &Env, token: Address) -> i128 {
        load_token_policy(env, &token).max_tx_amount
    }

    pub fn token_spent_in_window(env: &Env, token: Address) -> i128 {
        let policy = load_token_policy(env, &token);
        let current = env.ledger().sequence();
        let window = Self::window_ledgers(env);
        if current.saturating_sub(policy.window_start) >= window {
            return 0;
        }
        policy.spent_in_window
    }

    pub fn token_remaining_budget(env: &Env, token: Address) -> i128 {
        let policy = load_token_policy(env, &token);
        let spent = Self::token_spent_in_window(env, token);
        if policy.daily_budget > spent {
            policy.daily_budget - spent
        } else {
            0
        }
    }

    pub fn is_paused(env: &Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false)
    }

    pub fn approved_merchants(env: &Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::ApprovedMerchants)
            .unwrap_or_else(|| Vec::new(env))
    }

    pub fn is_merchant_approved(env: &Env, merchant: Address) -> bool {
        vec_contains(&Self::approved_merchants(env), &merchant)
    }

    pub fn approved_factories(env: &Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::ApprovedFactories)
            .unwrap_or_else(|| Vec::new(env))
    }

    pub fn is_factory_approved(env: &Env, factory: Address) -> bool {
        vec_contains(&Self::approved_factories(env), &factory)
    }

    pub fn approved_tokens(env: &Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::ApprovedTokens)
            .unwrap_or_else(|| Vec::new(env))
    }

    pub fn is_token_approved(env: &Env, token: Address) -> bool {
        vec_contains(&Self::approved_tokens(env), &token)
    }

    pub fn owned_channel_merchant(env: &Env, channel: Address) -> Option<Address> {
        if let Some(info) = env
            .storage()
            .persistent()
            .get::<DataKey, OwnedChannelInfo>(&DataKey::OwnedChannelV2(channel.clone()))
        {
            return Some(info.merchant);
        }
        // Backward-compatible fallback for v1 upgraded wallets
        env.storage()
            .persistent()
            .get::<DataKey, Address>(&DataKey::OwnedChannel(channel))
    }

    pub fn owned_channel_token(env: &Env, channel: Address) -> Option<Address> {
        if let Some(info) = env
            .storage()
            .persistent()
            .get::<DataKey, OwnedChannelInfo>(&DataKey::OwnedChannelV2(channel.clone()))
        {
            return Some(info.token);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::OwnedChannel(channel))
        {
            let tokens = Self::approved_tokens(env);
            if tokens.len() == 1 {
                return Some(tokens.get(0).unwrap());
            }
        }
        None
    }

    // -------------------------------------------------------------------------
    // Owner-Only Administrative Policy Controls
    // (All require `current_contract_address().require_auth()`, which __check_auth
    //  strictly blocks for the Agent key and permits ONLY for the Owner key —
    //  except `accept_owner`, which is additionally permitted for `PendingOwner`.)
    // -------------------------------------------------------------------------

    pub fn set_daily_budget(env: &Env, new_budget: i128) -> Result<(), WalletError> {
        env.current_contract_address().require_auth();
        if new_budget < 0 {
            return Err(WalletError::InvalidAmount);
        }
        let tokens = Self::approved_tokens(env);
        // Prevent silent no-op on multi-token wallets; require explicit set_token_budget().
        if tokens.len() > 1 {
            return Err(WalletError::MultiTokenPolicyRequired);
        }
        env.storage()
            .instance()
            .set(&DataKey::DailyBudget, &new_budget);
        if tokens.len() == 1 {
            let tok = tokens.get(0).unwrap();
            let mut policy = load_token_policy(env, &tok);
            policy.daily_budget = new_budget;
            env.storage()
                .instance()
                .set(&DataKey::TokenPolicy(tok), &policy);
        }
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("budget"),
        });
        Ok(())
    }

    pub fn set_max_tx_amount(env: &Env, new_max: i128) -> Result<(), WalletError> {
        env.current_contract_address().require_auth();
        if new_max < 0 {
            return Err(WalletError::InvalidAmount);
        }
        let tokens = Self::approved_tokens(env);
        // Prevent silent no-op on multi-token wallets; require explicit set_token_budget().
        if tokens.len() > 1 {
            return Err(WalletError::MultiTokenPolicyRequired);
        }
        env.storage().instance().set(&DataKey::MaxTxAmount, &new_max);
        if tokens.len() == 1 {
            let tok = tokens.get(0).unwrap();
            let mut policy = load_token_policy(env, &tok);
            policy.max_tx_amount = new_max;
            env.storage()
                .instance()
                .set(&DataKey::TokenPolicy(tok), &policy);
        }
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("max_tx"),
        });
        Ok(())
    }

    /// Configures an independent per-token daily budget and per-tx cap.
    pub fn set_token_budget(
        env: &Env,
        token: Address,
        daily_budget: i128,
        max_tx_amount: i128,
    ) -> Result<(), WalletError> {
        env.current_contract_address().require_auth();
        if daily_budget < 0 || max_tx_amount < 0 {
            return Err(WalletError::InvalidAmount);
        }
        let mut policy = load_token_policy(env, &token);
        policy.daily_budget = daily_budget;
        policy.max_tx_amount = max_tx_amount;
        env.storage()
            .instance()
            .set(&DataKey::TokenPolicy(token), &policy);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("tok_cap"),
        });
        Ok(())
    }

    pub fn set_window_ledgers(env: &Env, new_window: u32) -> Result<(), WalletError> {
        env.current_contract_address().require_auth();
        if new_window == 0 {
            return Err(WalletError::InvalidWindow);
        }
        env.storage()
            .instance()
            .set(&DataKey::WindowLedgers, &new_window);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("window"),
        });
        Ok(())
    }

    pub fn set_max_refund_waiting_period(env: &Env, new_max: u32) -> Result<(), WalletError> {
        env.current_contract_address().require_auth();
        if new_max == 0 || new_max > HARD_MAX_REFUND_WAITING_PERIOD {
            return Err(WalletError::RefundWaitTooLong);
        }
        env.storage()
            .instance()
            .set(&DataKey::MaxRefundWaitingPeriod, &new_max);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("max_wait"),
        });
        Ok(())
    }

    pub fn set_agent(env: &Env, new_agent: BytesN<32>) -> Result<(), WalletError> {
        env.current_contract_address().require_auth();
        if is_zero_key(&new_agent) || new_agent == Self::owner(env) {
            return Err(WalletError::InvalidKey);
        }
        if let Some(pending) = Self::pending_owner(env) {
            if new_agent == pending {
                return Err(WalletError::InvalidKey);
            }
        }
        env.storage().instance().set(&DataKey::Agent, &new_agent);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("agent"),
        });
        Ok(())
    }

    /// Step 1 of 2-step Owner rotation. Current Owner proposes a new Ed25519 Owner key.
    pub fn propose_owner(env: &Env, new_owner: BytesN<32>) -> Result<(), WalletError> {
        env.current_contract_address().require_auth();
        if is_zero_key(&new_owner) || new_owner == Self::agent(env) || new_owner == Self::owner(env)
        {
            return Err(WalletError::InvalidKey);
        }
        env.storage()
            .instance()
            .set(&DataKey::PendingOwner, &new_owner);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&OwnerProposed {
            pending_owner: new_owner,
        });
        Ok(())
    }

    /// Step 2 of 2-step Owner rotation. Pending Owner signs authorization to accept ownership.
    pub fn accept_owner(env: &Env) -> Result<(), WalletError> {
        env.current_contract_address().require_auth();
        let pending = Self::pending_owner(env).ok_or(WalletError::NoPendingOwner)?;
        if is_zero_key(&pending) || pending == Self::agent(env) {
            return Err(WalletError::InvalidKey);
        }
        env.storage().instance().set(&DataKey::Owner, &pending);
        env.storage().instance().remove(&DataKey::PendingOwner);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&OwnerUpdated { new_owner: pending });
        Ok(())
    }

    pub fn set_paused(env: &Env, paused: bool) {
        env.current_contract_address().require_auth();
        env.storage().instance().set(&DataKey::Paused, &paused);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("paused"),
        });
    }

    pub fn approve_merchant(env: &Env, merchant: Address) {
        env.current_contract_address().require_auth();
        let mut list = Self::approved_merchants(env);
        if !vec_contains(&list, &merchant) {
            list.push_back(merchant);
            env.storage()
                .instance()
                .set(&DataKey::ApprovedMerchants, &list);
        }
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("merchant"),
        });
    }

    pub fn revoke_merchant(env: &Env, merchant: Address) {
        env.current_contract_address().require_auth();
        let list = remove_address(env, Self::approved_merchants(env), &merchant);
        env.storage()
            .instance()
            .set(&DataKey::ApprovedMerchants, &list);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("merchant"),
        });
    }

    pub fn approve_factory(env: &Env, factory: Address) {
        env.current_contract_address().require_auth();
        let mut list = Self::approved_factories(env);
        if !vec_contains(&list, &factory) {
            list.push_back(factory);
            env.storage()
                .instance()
                .set(&DataKey::ApprovedFactories, &list);
        }
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("factory"),
        });
    }

    pub fn revoke_factory(env: &Env, factory: Address) {
        env.current_contract_address().require_auth();
        let list = remove_address(env, Self::approved_factories(env), &factory);
        env.storage()
            .instance()
            .set(&DataKey::ApprovedFactories, &list);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("factory"),
        });
    }

    pub fn approve_token(env: &Env, token: Address) {
        env.current_contract_address().require_auth();
        let mut list = Self::approved_tokens(env);
        if !vec_contains(&list, &token) {
            list.push_back(token.clone());
            env.storage()
                .instance()
                .set(&DataKey::ApprovedTokens, &list);
        }
        let policy_key = DataKey::TokenPolicy(token);
        if !env.storage().instance().has(&policy_key) {
            // Fail closed (daily_budget = 0) for newly approved tokens until the Owner
            // explicitly sets a per-token budget via `set_token_budget()`, preventing unit confusion.
            env.storage().instance().set(
                &policy_key,
                &TokenPolicy {
                    daily_budget: 0,
                    max_tx_amount: 0,
                    window_start: env.ledger().sequence(),
                    spent_in_window: 0,
                },
            );
        }
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("token"),
        });
    }

    pub fn revoke_token(env: &Env, token: Address) {
        env.current_contract_address().require_auth();
        let list = remove_address(env, Self::approved_tokens(env), &token);
        env.storage()
            .instance()
            .set(&DataKey::ApprovedTokens, &list);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&PolicyUpdated {
            field: symbol_short!("token"),
        });
    }

    /// Owner escape-hatch to register a pre-existing channel owned by this wallet.
    pub fn register_owned_channel(env: &Env, channel: Address, merchant: Address, token: Address) {
        env.current_contract_address().require_auth();
        let key = DataKey::OwnedChannelV2(channel);
        env.storage()
            .persistent()
            .set(&key, &OwnedChannelInfo { merchant, token });
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_BUMP_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
    }

    /// Owner-only in-place Soroban WASM upgrade (`update_current_contract_wasm`).
    /// Strictly blocked for the Agent key by `__check_auth` (`ctx.contract == self_addr`).
    pub fn upgrade(env: &Env, new_wasm_hash: BytesN<32>) {
        env.current_contract_address().require_auth();
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&ContractUpgraded {
            new_wasm_hash: new_wasm_hash.clone(),
        });
        env.deployer().update_current_contract_wasm(new_wasm_hash);
    }
}

#[contractimpl]
impl CustomAccountInterface for AgentWallet {
    type Signature = WalletSignature;
    type Error = WalletError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: WalletSignature,
        auth_contexts: Vec<Context>,
    ) -> Result<(), WalletError> {
        let owner = Self::owner(&env);
        let agent = Self::agent(&env);
        let pending_owner = Self::pending_owner(&env);

        let is_owner = signature.public_key == owner;
        let is_pending_owner = !is_owner
            && pending_owner
                .as_ref()
                .map(|p| *p == signature.public_key)
                .unwrap_or(false);
        let is_agent = !is_owner && !is_pending_owner && signature.public_key == agent;
        if !is_owner && !is_pending_owner && !is_agent {
            return Err(WalletError::UnauthorizedSigner);
        }

        // Cryptographic Ed25519 verification over the Soroban authorization payload hash.
        // Traps immediately if the signature is forged or invalid.
        let payload_bytes: Bytes = signature_payload.into();
        env.crypto()
            .ed25519_verify(&signature.public_key, &payload_bytes, &signature.signature);

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Owner has unrestricted authority over this smart account.
        if is_owner {
            return Ok(());
        }

        let self_addr = env.current_contract_address();

        // Pending Owner may ONLY authorize `self.accept_owner()` with no piggybacked calls.
        if is_pending_owner {
            if auth_contexts.len() != 1 {
                return Err(WalletError::ActionNotAllowed);
            }
            let sym_accept_owner = Symbol::new(&env, "accept_owner");
            if let Context::Contract(ctx) = auth_contexts.get(0).unwrap() {
                if ctx.contract == self_addr
                    && ctx.fn_name == sym_accept_owner
                    && ctx.args.is_empty()
                {
                    return Ok(());
                }
            }
            return Err(WalletError::ActionNotAllowed);
        }

        // Agent policy enforcement: fail closed on pause, unapproved targets, or budget overrun.
        if Self::is_paused(&env) {
            return Err(WalletError::WalletPaused);
        }

        let approved_merchants = Self::approved_merchants(&env);
        let approved_factories = Self::approved_factories(&env);
        let approved_tokens = Self::approved_tokens(&env);
        let max_refund_wait = Self::max_refund_waiting_period(&env);

        let mut requested_spend_by_token: Vec<(Address, i128)> = Vec::new(&env);
        let mut newly_opened_channels: Vec<(Address, OwnedChannelInfo)> = Vec::new(&env);

        // Track validated Factory::open & Channel::top_up calls in this transaction so their
        // flattened Soroban sub-invocations (`__constructor` + `token::transfer` into the channel)
        // are matched 1-to-1 without double-counting spend or permitting piggybacked transfers.
        let mut pending_open_transfers: Vec<(Address, Address, i128, bool)> = Vec::new(&env); // (channel, token, amount, consumed)
        let mut pending_open_ctors: Vec<(Address, Address, BytesN<32>, Address, i128, u32, bool)> =
            Vec::new(&env); // (channel, token, commitment_key, merchant, amount, wait, consumed)
        let mut pending_topup_transfers: Vec<(Address, Address, i128, bool)> = Vec::new(&env); // (channel, token, amount, consumed)

        let sym_open = symbol_short!("open");
        let sym_ctor = Symbol::new(&env, "__constructor");
        let sym_transfer = symbol_short!("transfer");
        let sym_top_up = symbol_short!("top_up");
        let sym_close_start = Symbol::new(&env, "close_start");
        let sym_refund = symbol_short!("refund");

        // Pass 1: Validate top-level MPP channel `open` and `top_up` invocations first.
        for context in auth_contexts.iter() {
            if let Context::Contract(ctx) = context {
                if ctx.contract == self_addr {
                    return Err(WalletError::ActionNotAllowed);
                }
                if ctx.fn_name == sym_open {
                    if !vec_contains(&approved_factories, &ctx.contract) {
                        return Err(WalletError::FactoryNotApproved);
                    }
                    if ctx.args.len() != 7 {
                        return Err(WalletError::InvalidArguments);
                    }
                    let salt: BytesN<32> =
                        BytesN::<32>::try_from_val(&env, &ctx.args.get(0).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;
                    let token: Address = Address::try_from_val(&env, &ctx.args.get(1).unwrap())
                        .map_err(|_| WalletError::InvalidArguments)?;
                    let from: Address = Address::try_from_val(&env, &ctx.args.get(2).unwrap())
                        .map_err(|_| WalletError::InvalidArguments)?;
                    let commitment_key: BytesN<32> =
                        BytesN::<32>::try_from_val(&env, &ctx.args.get(3).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;
                    let to: Address = Address::try_from_val(&env, &ctx.args.get(4).unwrap())
                        .map_err(|_| WalletError::InvalidArguments)?;
                    let amount: i128 = i128::try_from_val(&env, &ctx.args.get(5).unwrap())
                        .map_err(|_| WalletError::InvalidArguments)?;
                    let refund_waiting_period: u32 =
                        u32::try_from_val(&env, &ctx.args.get(6).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;

                    if from != self_addr {
                        return Err(WalletError::InvalidArguments);
                    }
                    if !vec_contains(&approved_tokens, &token) {
                        return Err(WalletError::TokenNotApproved);
                    }
                    if !vec_contains(&approved_merchants, &to) {
                        return Err(WalletError::MerchantNotApproved);
                    }
                    if amount <= 0 {
                        return Err(WalletError::InvalidAmount);
                    }
                    if refund_waiting_period == 0 || refund_waiting_period > max_refund_wait {
                        return Err(WalletError::RefundWaitTooLong);
                    }

                    add_token_spend(&mut requested_spend_by_token, &token, amount)?;

                    let deployment_salt: BytesN<32> = env
                        .crypto()
                        .sha256(&DeploymentSaltPreimage(self_addr.clone(), salt).to_xdr(&env))
                        .into();
                    let channel_addr = env
                        .deployer()
                        .with_address(ctx.contract.clone(), deployment_salt)
                        .deployed_address();

                    newly_opened_channels.push_back((
                        channel_addr.clone(),
                        OwnedChannelInfo {
                            merchant: to.clone(),
                            token: token.clone(),
                        },
                    ));
                    pending_open_ctors.push_back((
                        channel_addr.clone(),
                        token.clone(),
                        commitment_key,
                        to,
                        amount,
                        refund_waiting_period,
                        false,
                    ));
                    pending_open_transfers.push_back((channel_addr, token, amount, false));
                } else if ctx.fn_name == sym_top_up {
                    let info = load_and_bump_owned_channel(&env, &ctx.contract, &approved_tokens)
                        .ok_or(WalletError::ChannelNotOwned)?;

                    if !vec_contains(&approved_merchants, &info.merchant) {
                        return Err(WalletError::MerchantNotApproved);
                    }
                    if !vec_contains(&approved_tokens, &info.token) {
                        return Err(WalletError::TokenNotApproved);
                    }
                    if ctx.args.len() != 1 {
                        return Err(WalletError::InvalidArguments);
                    }
                    let amount: i128 = i128::try_from_val(&env, &ctx.args.get(0).unwrap())
                        .map_err(|_| WalletError::InvalidArguments)?;
                    if amount <= 0 {
                        return Err(WalletError::InvalidAmount);
                    }
                    add_token_spend(&mut requested_spend_by_token, &info.token, amount)?;
                    pending_topup_transfers.push_back((
                        ctx.contract.clone(),
                        info.token,
                        amount,
                        false,
                    ));
                }
            } else {
                return Err(WalletError::ActionNotAllowed);
            }
        }

        // Pass 2: Validate every remaining context (sub-invocations, x402/charge transfers, exits).
        for context in auth_contexts.iter() {
            match context {
                Context::Contract(ctx) => {
                    if ctx.contract == self_addr {
                        return Err(WalletError::ActionNotAllowed);
                    }

                    if ctx.fn_name == sym_open || ctx.fn_name == sym_top_up {
                        // Already validated & accounted in Pass 1.
                        continue;
                    } else if ctx.fn_name == sym_ctor {
                        // Must match the exact channel & all 6 parameters from a Pass-1 Factory::open:
                        // __constructor(token, from, commitment_key, to, amount, refund_waiting_period)
                        if ctx.args.len() != 6 {
                            return Err(WalletError::ActionNotAllowed);
                        }
                        let token: Address =
                            Address::try_from_val(&env, &ctx.args.get(0).unwrap())
                                .map_err(|_| WalletError::InvalidArguments)?;
                        let from: Address = Address::try_from_val(&env, &ctx.args.get(1).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;
                        let commitment_key: BytesN<32> =
                            BytesN::<32>::try_from_val(&env, &ctx.args.get(2).unwrap())
                                .map_err(|_| WalletError::InvalidArguments)?;
                        let to: Address = Address::try_from_val(&env, &ctx.args.get(3).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;
                        let amount: i128 = i128::try_from_val(&env, &ctx.args.get(4).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;
                        let refund_waiting_period: u32 =
                            u32::try_from_val(&env, &ctx.args.get(5).unwrap())
                                .map_err(|_| WalletError::InvalidArguments)?;

                        if from != self_addr {
                            return Err(WalletError::InvalidArguments);
                        }
                        let mut matched = false;
                        for i in 0..pending_open_ctors.len() {
                            let (ch, tok, ck, merch, amt, wait, consumed) =
                                pending_open_ctors.get(i).unwrap();
                            if !consumed
                                && ch == ctx.contract
                                && tok == token
                                && ck == commitment_key
                                && merch == to
                                && amt == amount
                                && wait == refund_waiting_period
                            {
                                pending_open_ctors
                                    .set(i, (ch, tok, ck, merch, amt, wait, true));
                                matched = true;
                                break;
                            }
                        }
                        if !matched {
                            return Err(WalletError::ActionNotAllowed);
                        }
                    } else if ctx.fn_name == sym_transfer {
                        // Either a 1-to-1 matched sub-invocation of Factory::open / Channel::top_up,
                        // OR a direct x402 / MPP charge SEP-41 token::transfer(from, to, amount).
                        if !vec_contains(&approved_tokens, &ctx.contract) {
                            return Err(WalletError::TokenNotApproved);
                        }
                        if ctx.args.len() != 3 {
                            return Err(WalletError::InvalidArguments);
                        }
                        let from: Address = Address::try_from_val(&env, &ctx.args.get(0).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;
                        let to: Address = Address::try_from_val(&env, &ctx.args.get(1).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;
                        let amount: i128 = i128::try_from_val(&env, &ctx.args.get(2).unwrap())
                            .map_err(|_| WalletError::InvalidArguments)?;

                        if from != self_addr {
                            return Err(WalletError::InvalidArguments);
                        }
                        if amount <= 0 {
                            return Err(WalletError::InvalidAmount);
                        }

                        // Check if this transfer is the exact sub-invocation of a Pass-1 Factory::open
                        let mut consumed_by_channel_op = false;
                        for i in 0..pending_open_transfers.len() {
                            let (ch, tok, amt, consumed) = pending_open_transfers.get(i).unwrap();
                            if !consumed && ch == to && tok == ctx.contract && amt == amount {
                                pending_open_transfers.set(i, (ch, tok, amt, true));
                                consumed_by_channel_op = true;
                                break;
                            }
                        }

                        // Or the exact sub-invocation of a Pass-1 Channel::top_up (matching token too!)
                        if !consumed_by_channel_op {
                            for i in 0..pending_topup_transfers.len() {
                                let (ch, tok, amt, consumed) =
                                    pending_topup_transfers.get(i).unwrap();
                                if !consumed && ch == to && tok == ctx.contract && amt == amount {
                                    pending_topup_transfers.set(i, (ch, tok, amt, true));
                                    consumed_by_channel_op = true;
                                    break;
                                }
                            }
                        }

                        if !consumed_by_channel_op {
                            // Standalone x402 / MPP charge transfer -> enforce merchant allowlist + per-token budget
                            if !vec_contains(&approved_merchants, &to) {
                                return Err(WalletError::MerchantNotApproved);
                            }
                            add_token_spend(&mut requested_spend_by_token, &ctx.contract, amount)?;
                        }
                    } else if ctx.fn_name == sym_close_start || ctx.fn_name == sym_refund {
                        // Unilateral exit on a channel opened by this wallet (returns funds to wallet)
                        let key_v2 = DataKey::OwnedChannelV2(ctx.contract.clone());
                        let key_v1 = DataKey::OwnedChannel(ctx.contract.clone());
                        if env.storage().persistent().has(&key_v2) {
                            env.storage().persistent().extend_ttl(
                                &key_v2,
                                PERSISTENT_BUMP_THRESHOLD,
                                PERSISTENT_BUMP_AMOUNT,
                            );
                        } else if env.storage().persistent().has(&key_v1) {
                            env.storage().persistent().extend_ttl(
                                &key_v1,
                                PERSISTENT_BUMP_THRESHOLD,
                                PERSISTENT_BUMP_AMOUNT,
                            );
                        } else {
                            return Err(WalletError::ChannelNotOwned);
                        }
                    } else {
                        return Err(WalletError::ActionNotAllowed);
                    }
                }
                _ => {
                    return Err(WalletError::ActionNotAllowed);
                }
            }
        }

        // Per-token ceilings and budgets. "Rolling" elsewhere in this file means: resets on the first spend after the window.
        let window_ledgers = Self::window_ledgers(&env);
        let current_ledger = env.ledger().sequence();
        let single_token = approved_tokens.len() == 1;

        for (token, token_spend) in requested_spend_by_token.iter() {
            if token_spend <= 0 {
                continue;
            }
            let mut policy = load_token_policy(&env, &token);
            if policy.max_tx_amount > 0 && token_spend > policy.max_tx_amount {
                return Err(WalletError::PerTxLimitExceeded);
            }

            if current_ledger.saturating_sub(policy.window_start) >= window_ledgers {
                policy.spent_in_window = 0;
                policy.window_start = current_ledger;
            }

            let new_spent = policy
                .spent_in_window
                .checked_add(token_spend)
                .ok_or(WalletError::AmountOverflow)?;
            if new_spent > policy.daily_budget {
                return Err(WalletError::DailyBudgetExceeded);
            }

            policy.spent_in_window = new_spent;
            env.storage()
                .instance()
                .set(&DataKey::TokenPolicy(token.clone()), &policy);

            if single_token {
                env.storage()
                    .instance()
                    .set(&DataKey::WindowStartLedger, &policy.window_start);
                env.storage()
                    .instance()
                    .set(&DataKey::SpentInWindow, &new_spent);
            }

            env.events().publish_event(&BudgetSpend {
                token,
                amount: token_spend,
                spent_in_window: new_spent,
                daily_budget: policy.daily_budget,
                window_start: policy.window_start,
            });
        }

        // Persist newly opened channels after all policy & budget checks succeed.
        for (channel_addr, info) in newly_opened_channels.iter() {
            let key = DataKey::OwnedChannelV2(channel_addr);
            env.storage().persistent().set(&key, &info);
            env.storage()
                .persistent()
                .extend_ttl(&key, PERSISTENT_BUMP_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
        }

        Ok(())
    }
}

fn load_and_bump_owned_channel(
    env: &Env,
    channel: &Address,
    approved_tokens: &Vec<Address>,
) -> Option<OwnedChannelInfo> {
    let key_v2 = DataKey::OwnedChannelV2(channel.clone());
    if let Some(info) = env
        .storage()
        .persistent()
        .get::<DataKey, OwnedChannelInfo>(&key_v2)
    {
        env.storage().persistent().extend_ttl(
            &key_v2,
            PERSISTENT_BUMP_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
        return Some(info);
    }
    // Graceful v1 -> v2 upgrade fallback when a single-token wallet had v1 OwnedChannel(Address)
    let key_v1 = DataKey::OwnedChannel(channel.clone());
    if let Some(merchant) = env.storage().persistent().get::<DataKey, Address>(&key_v1) {
        env.storage().persistent().extend_ttl(
            &key_v1,
            PERSISTENT_BUMP_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
        if approved_tokens.len() == 1 {
            return Some(OwnedChannelInfo {
                merchant,
                token: approved_tokens.get(0).unwrap(),
            });
        }
    }
    None
}

fn is_zero_key(key: &BytesN<32>) -> bool {
    let arr = key.to_array();
    for b in arr.iter() {
        if *b != 0 {
            return false;
        }
    }
    true
}

fn load_token_policy(env: &Env, token: &Address) -> TokenPolicy {
    if let Some(policy) = env
        .storage()
        .instance()
        .get::<DataKey, TokenPolicy>(&DataKey::TokenPolicy(token.clone()))
    {
        return policy;
    }
    let tokens = AgentWallet::approved_tokens(env);
    if tokens.len() == 1 && tokens.get(0).unwrap() == *token {
        return TokenPolicy {
            daily_budget: env
                .storage()
                .instance()
                .get(&DataKey::DailyBudget)
                .unwrap_or(0),
            max_tx_amount: env
                .storage()
                .instance()
                .get(&DataKey::MaxTxAmount)
                .unwrap_or(0),
            window_start: env
                .storage()
                .instance()
                .get(&DataKey::WindowStartLedger)
                .unwrap_or_else(|| env.ledger().sequence()),
            spent_in_window: env
                .storage()
                .instance()
                .get(&DataKey::SpentInWindow)
                .unwrap_or(0),
        };
    }
    // Fail-closed for any unconfigured token in a multi-token wallet.
    TokenPolicy {
        daily_budget: 0,
        max_tx_amount: 0,
        window_start: env.ledger().sequence(),
        spent_in_window: 0,
    }
}

fn add_token_spend(
    list: &mut Vec<(Address, i128)>,
    token: &Address,
    amount: i128,
) -> Result<(), WalletError> {
    for i in 0..list.len() {
        let (tok, current) = list.get(i).unwrap();
        if tok == *token {
            let next = current
                .checked_add(amount)
                .ok_or(WalletError::AmountOverflow)?;
            list.set(i, (tok, next));
            return Ok(());
        }
    }
    list.push_back((token.clone(), amount));
    Ok(())
}

fn vec_contains(list: &Vec<Address>, target: &Address) -> bool {
    for item in list.iter() {
        if item == *target {
            return true;
        }
    }
    false
}

fn dedup_addresses(env: &Env, items: Vec<Address>) -> Vec<Address> {
    let mut out = Vec::new(env);
    for item in items.iter() {
        if !vec_contains(&out, &item) {
            out.push_back(item);
        }
    }
    out
}

fn remove_address(env: &Env, items: Vec<Address>, target: &Address) -> Vec<Address> {
    let mut out = Vec::new(env);
    for item in items.iter() {
        if item != *target {
            out.push_back(item);
        }
    }
    out
}

#[cfg(test)]
mod test;
