#![cfg(test)]

use ed25519_dalek::SigningKey;
use soroban_sdk::{testutils::Address as _, Address, BytesN, Env, Vec};

use crate::{AgentWalletFactory, AgentWalletFactoryClient};

mod agent_wallet_contract {
    #[allow(unused_imports)]
    use soroban_sdk::auth::Context;
    soroban_sdk::contractimport!(
        file = "../agent-wallet/target/wasm32v1-none/release/agent_wallet.wasm"
    );
}

#[test]
fn test_factory_creates_isolated_agent_wallets_and_updates_wasm() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let wasm_hash = env.deployer().upload_contract_wasm(agent_wallet_contract::WASM);
    let factory_id = env.register(AgentWalletFactory, (&admin, &wasm_hash));
    let factory = AgentWalletFactoryClient::new(&env, &factory_id);

    assert_eq!(factory.admin(), admin);
    assert_eq!(factory.wasm_hash(), wasm_hash);

    let owner_sk = SigningKey::from_bytes(&[1u8; 32]);
    let agent_sk = SigningKey::from_bytes(&[2u8; 32]);
    let owner_pk = BytesN::from_array(&env, &owner_sk.verifying_key().to_bytes());
    let agent_pk = BytesN::from_array(&env, &agent_sk.verifying_key().to_bytes());

    let merchant = Address::generate(&env);
    let ch_factory = Address::generate(&env);
    let token = Address::generate(&env);

    let wallet_addr = factory.create_wallet(
        &BytesN::from_array(&env, &[7u8; 32]),
        &owner_pk,
        &agent_pk,
        &50_000_000i128,
        &10_000_000i128,
        &17_280u32,
        &Vec::from_array(&env, [merchant.clone()]),
        &Vec::from_array(&env, [ch_factory.clone()]),
        &Vec::from_array(&env, [token.clone()]),
    );

    let wallet = agent_wallet_contract::Client::new(&env, &wallet_addr);
    assert_eq!(wallet.owner(), owner_pk);
    assert_eq!(wallet.agent(), agent_pk);
    assert_eq!(wallet.daily_budget(), 50_000_000);
    assert_eq!(wallet.max_tx_amount(), 10_000_000);
    assert_eq!(wallet.version(), 2);
    assert!(wallet.is_merchant_approved(&merchant));
    assert!(wallet.is_factory_approved(&ch_factory));
    assert!(wallet.is_token_approved(&token));

    // CRIT-2 anti-front-running: same (owner, salt) with tampered agent or budget MUST deploy to a DIFFERENT address!
    let attacker_pk = BytesN::from_array(&env, &SigningKey::from_bytes(&[8u8; 32]).verifying_key().to_bytes());
    let tampered_agent_addr = factory.create_wallet(
        &BytesN::from_array(&env, &[7u8; 32]),
        &owner_pk,
        &attacker_pk,
        &50_000_000i128,
        &10_000_000i128,
        &17_280u32,
        &Vec::from_array(&env, [merchant.clone()]),
        &Vec::from_array(&env, [ch_factory.clone()]),
        &Vec::from_array(&env, [token.clone()]),
    );
    assert_ne!(wallet_addr, tampered_agent_addr);

    // Different owner with same salt deploys to a distinct address (anti-squatting)
    let owner2_pk = BytesN::from_array(&env, &SigningKey::from_bytes(&[9u8; 32]).verifying_key().to_bytes());
    let wallet2_addr = factory.create_wallet(
        &BytesN::from_array(&env, &[7u8; 32]),
        &owner2_pk,
        &agent_pk,
        &50_000_000i128,
        &0i128,
        &17_280u32,
        &Vec::from_array(&env, [merchant]),
        &Vec::from_array(&env, [ch_factory]),
        &Vec::from_array(&env, [token]),
    );
    assert_ne!(wallet_addr, wallet2_addr);

    // Admin can update future WASM hash
    let new_hash = BytesN::from_array(&env, &[0xCC; 32]);
    factory.set_wasm(&new_hash);
    assert_eq!(factory.wasm_hash(), new_hash);

    // MED-2: 2-step admin transfer (propose_admin -> accept_admin)
    let new_admin = Address::generate(&env);
    factory.propose_admin(&new_admin);
    assert_eq!(factory.pending_admin(), Some(new_admin.clone()));
    assert_eq!(factory.admin(), admin);
    factory.accept_admin();
    assert_eq!(factory.admin(), new_admin);
    assert_eq!(factory.pending_admin(), None);
}
