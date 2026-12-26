//! # Inferenx Agent Wallet Factory
//!
//! Deploys isolated, policy-enforced [`AgentWallet`] Soroban Smart Accounts in a single
//! `InvokeContract` transaction — enabling 1-click browser wallet creation (Freighter, Varial,
//! Stellar Wallets Kit) and CLI onboarding without uploading WASM per user.
//!
//! ## Upgradeability Model
//! - **Future wallets:** The factory admin can call `set_wasm(new_wasm_hash)` to point all future
//!   `create_wallet()` deployments at a newly audited/patched `agent_wallet.wasm`.
//! - **Existing wallets:** Each deployed `AgentWallet` is non-custodial and controlled solely by
//!   its own `Owner` key, who can independently invoke `wallet.upgrade(new_wasm_hash)` (or sweep
//!   funds out) at any time — the factory admin can NEVER alter or access an existing user's wallet.

#![no_std]

use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, BytesN, Env, Vec,
};

const INSTANCE_BUMP_THRESHOLD: u32 = 17_280;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    WasmHash,
}

/// Binds each deployed wallet address to `(owner_pubkey, salt)` so no third party can front-run
/// or squat another owner's deterministic smart account address.
#[contracttype]
struct WalletSaltPreimage(BytesN<32>, BytesN<32>);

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

    /// Transfers factory admin authority to a new address (e.g., multisig or cold key). Admin only.
    pub fn set_admin(env: &Env, new_admin: Address) {
        let admin = Self::admin(env);
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        env.events().publish_event(&AdminUpdated { new_admin });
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
        let deployment_salt: BytesN<32> = env
            .crypto()
            .sha256(&WalletSaltPreimage(owner.clone(), salt).to_xdr(env))
            .into();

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
