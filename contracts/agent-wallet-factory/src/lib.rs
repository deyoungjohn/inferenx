//! # Inferenx Agent Wallet Factory
//!
//! Deploys isolated, policy-enforced [`AgentWallet`] Soroban Smart Accounts in a single
//! `InvokeContract` transaction — enabling 1-click browser wallet creation (Freighter, Varial,
//! Stellar Wallets Kit) and CLI onboarding without uploading WASM per user.
//!
//! ## Security & Upgradeability Model
//! - **Anti-front-running deterministic addresses:** `deployment_salt` is computed over the
//!   full initialization tuple (`owner`, `agent`, budgets, allowlists, `salt`), so no attacker
//!   can front-run a counterfactual address with altered policy parameters.
//! - **2-step Admin transfer:** `propose_admin` + `accept_admin` prevents accidental lockout.
//! - **Future wallets:** The factory admin can call `set_wasm(new_wasm_hash)` to point all future
//!   `create_wallet()` deployments at a newly audited/patched `agent_wallet.wasm`.
//! - **Existing wallets:** Each deployed `AgentWallet` is non-custodial and controlled solely by
//!   its own `Owner` key, who can independently invoke `wallet.upgrade(new_wasm_hash)` (or sweep
//!   funds out) at any time — the factory admin can NEVER alter or access an existing user's wallet.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address,
    BytesN, Env, Vec,
};

const INSTANCE_BUMP_THRESHOLD: u32 = 17_280;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FactoryError {
    NoPendingAdmin = 1,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    PendingAdmin,
    WasmHash,
}

/// Binds each deployed wallet address to the FULL initialization parameter tuple plus `salt`
/// so no third party can front-run or squat a counterfactual wallet address with altered policies.
#[contracttype]
struct WalletSaltPreimage {
    wasm_hash: BytesN<32>,
    owner: BytesN<32>,
    agent: BytesN<32>,
    daily_budget: i128,
    max_tx_amount: i128,
    window_ledgers: u32,
    approved_merchants: Vec<Address>,
    approved_factories: Vec<Address>,
    approved_tokens: Vec<Address>,
    salt: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletCreated {
    pub wallet: Address,
    pub owner: BytesN<32>,
    pub agent: BytesN<32>,
    pub daily_budget: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WasmUpdated {
    pub wasm_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminProposed {
    pub pending_admin: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminUpdated {
    pub new_admin: Address,
}

#[contract]
pub struct AgentWalletFactory;

#[contractimpl]
impl AgentWalletFactory {
    /// Initializes the factory with an admin and the `agent_wallet.wasm` hash.
    pub fn __constructor(env: &Env, admin: Address, wasm_hash: BytesN<32>) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::WasmHash, &wasm_hash);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
    }

    pub fn admin(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn pending_admin(env: &Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::PendingAdmin)
    }

    pub fn wasm_hash(env: &Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::WasmHash).unwrap()
    }

    /// Updates the `agent_wallet.wasm` hash used for all future `create_wallet()` deployments.
    /// Does not modify any already-deployed user wallets. Admin only.
    pub fn set_wasm(env: &Env, wasm_hash: BytesN<32>) {
        let admin = Self::admin(env);
        admin.require_auth();
        env.storage().instance().set(&DataKey::WasmHash, &wasm_hash);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&WasmUpdated { wasm_hash });
    }

    /// Step 1 of 2-step factory admin rotation. Current admin proposes a new admin address.
    pub fn propose_admin(env: &Env, new_admin: Address) {
        let admin = Self::admin(env);
        admin.require_auth();
        env.storage()
            .instance()
            .set(&DataKey::PendingAdmin, &new_admin);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&AdminProposed {
            pending_admin: new_admin,
        });
    }

    /// Step 2 of 2-step factory admin rotation. Pending admin accepts authority.
    pub fn accept_admin(env: &Env) -> Result<(), FactoryError> {
        let pending = Self::pending_admin(env).ok_or(FactoryError::NoPendingAdmin)?;
        pending.require_auth();
        env.storage().instance().set(&DataKey::Admin, &pending);
        env.storage().instance().remove(&DataKey::PendingAdmin);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&AdminUpdated { new_admin: pending });
        Ok(())
    }

    /// Deploys a new isolated `AgentWallet` smart account in a single Soroban `InvokeContract` call.
    #[allow(clippy::too_many_arguments)]
    pub fn create_wallet(
        env: &Env,
        salt: BytesN<32>,
        owner: BytesN<32>,
        agent: BytesN<32>,
        daily_budget: i128,
        max_tx_amount: i128,
        window_ledgers: u32,
        approved_merchants: Vec<Address>,
        approved_factories: Vec<Address>,
        approved_tokens: Vec<Address>,
    ) -> Address {
        let wasm_hash = Self::wasm_hash(env);
        let preimage = WalletSaltPreimage {
            wasm_hash: wasm_hash.clone(),
            owner: owner.clone(),
            agent: agent.clone(),
            daily_budget,
            max_tx_amount,
            window_ledgers,
            approved_merchants: approved_merchants.clone(),
            approved_factories: approved_factories.clone(),
            approved_tokens: approved_tokens.clone(),
            salt,
        };
        let deployment_salt: BytesN<32> = env.crypto().sha256(&preimage.to_xdr(env)).into();

        let wallet = env.deployer().with_current_contract(deployment_salt).deploy_v2(
            wasm_hash,
            (
                owner.clone(),
                agent.clone(),
                daily_budget,
                max_tx_amount,
                window_ledgers,
                approved_merchants,
                approved_factories,
                approved_tokens,
            ),
        );

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&WalletCreated {
            wallet: wallet.clone(),
            owner,
            agent,
            daily_budget,
        });

        wallet
    }
}

#[cfg(test)]
mod test;
