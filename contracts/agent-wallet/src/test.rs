#![cfg(test)]

use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    auth::{Context, ContractContext},
    symbol_short,
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, IntoVal, Symbol, Val, Vec,
};

use crate::{AgentWallet, AgentWalletClient, WalletError, WalletSignature};

mod channel_contract {
    soroban_sdk::contractimport!(
        file = "../one-way-channel/target/wasm32v1-none/release/channel.wasm"
    );
}

mod factory_contract {
    soroban_sdk::contractimport!(
        file = "../one-way-channel/target/wasm32v1-none/release/channel_factory.wasm"
    );
}

fn make_key(env: &Env, seed: u8) -> (SigningKey, BytesN<32>) {
    let sk = SigningKey::from_bytes(&[seed; 32]);
    let pk = BytesN::from_array(env, &sk.verifying_key().to_bytes());
    (sk, pk)
}

fn sign_payload(env: &Env, sk: &SigningKey, payload: &BytesN<32>) -> WalletSignature {
    let sig = sk.sign(&payload.to_array());
    WalletSignature {
        public_key: BytesN::from_array(env, &sk.verifying_key().to_bytes()),
        signature: BytesN::from_array(env, &sig.to_bytes()),
    }
}

fn create_token<'a>(env: &Env) -> (Address, TokenClient<'a>, StellarAssetClient<'a>) {
    let admin = Address::generate(env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    let addr = sac.address();
    (addr.clone(), TokenClient::new(env, &addr), StellarAssetClient::new(env, &addr))
}

struct TestFixture<'a> {
    env: Env,
    owner_sk: SigningKey,
    agent_sk: SigningKey,
    wallet_id: Address,
    wallet: AgentWalletClient<'a>,
    factory_id: Address,
    token_id: Address,
    merchant: Address,
    evil_merchant: Address,
}

fn setup(daily_budget: i128, max_tx: i128, window_ledgers: u32) -> TestFixture<'static> {
    let env = Env::default();
    env.ledger().set_sequence_number(1000);

    let (owner_sk, owner_pk) = make_key(&env, 1);
    let (agent_sk, agent_pk) = make_key(&env, 2);

    let (token_id, _token_client, _sac_admin) = create_token(&env);
    let factory_admin = Address::generate(&env);
    let channel_wasm_hash = env.deployer().upload_contract_wasm(channel_contract::WASM);
    let factory_id = env.register(factory_contract::WASM, (&factory_admin, &channel_wasm_hash));

    let merchant = Address::generate(&env);
    let evil_merchant = Address::generate(&env);

    let merchants = Vec::from_array(&env, [merchant.clone()]);
    let factories = Vec::from_array(&env, [factory_id.clone()]);
    let tokens = Vec::from_array(&env, [token_id.clone()]);

    let wallet_id = env.register(
        AgentWallet,
        (
            &owner_pk,
            &agent_pk,
            &daily_budget,
            &max_tx,
            &window_ledgers,
            &merchants,
            &factories,
            &tokens,
        ),
    );

    // Leak env reference only for test fixture convenience? No — construct client per test!
    let _ = wallet_id.clone();
    let env_ref: &'static Env = Box::leak(Box::new(env));
    let wallet = AgentWalletClient::new(env_ref, &wallet_id);

    TestFixture {
        env: env_ref.clone(),
        owner_sk,
        agent_sk,
        wallet_id,
        wallet,
        factory_id,
        token_id,
        merchant,
        evil_merchant,
    }
}

extern crate std;
use std::boxed::Box;

fn make_transfer_ctx(env: &Env, token: &Address, from: &Address, to: &Address, amount: i128) -> Context {
    Context::Contract(ContractContext {
        contract: token.clone(),
        fn_name: symbol_short!("transfer"),
        args: (from.clone(), to.clone(), amount).into_val(env),
    })
}

fn make_open_ctx(
    env: &Env,
    factory: &Address,
    salt: &BytesN<32>,
    token: &Address,
    from: &Address,
    commitment_key: &BytesN<32>,
    to: &Address,
    amount: i128,
    wait: u32,
) -> Context {
    Context::Contract(ContractContext {
        contract: factory.clone(),
        fn_name: symbol_short!("open"),
        args: (
            salt.clone(),
            token.clone(),
            from.clone(),
            commitment_key.clone(),
            to.clone(),
            amount,
            wait,
        )
            .into_val(env),
    })
}

#[test]
fn test_x402_transfer_enforces_merchant_and_daily_budget() {
    let f = setup(10_000_000, 6_000_000, 100); // $1.00 daily, $0.60 max/tx, 100 ledgers
    let payload = BytesN::from_array(&f.env, &[42u8; 32]);
    let sig: Val = sign_payload(&f.env, &f.agent_sk, &payload).into_val(&f.env);

    // 1. Approved merchant within per-tx & daily budget -> SUCCEEDS
    let ok_ctx = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.merchant, 5_000_000)],
    );
    let res = f.env.try_invoke_contract_check_auth::<WalletError>(
        &f.wallet_id,
        &payload,
        sig,
        &ok_ctx,
    );
    assert!(res.is_ok(), "approved transfer within budget should succeed");
    assert_eq!(f.wallet.spent_in_window(), 5_000_000);
    assert_eq!(f.wallet.remaining_budget(), 5_000_000);

    // 2. Unapproved merchant -> REJECTED (MerchantNotApproved)
    let bad_merchant_ctx = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.evil_merchant, 1_000_000)],
    );
    let err = f.env.try_invoke_contract_check_auth::<WalletError>(
        &f.wallet_id,
        &payload,
        sig,
        &bad_merchant_ctx,
    );
    assert_eq!(err, Err(Ok(WalletError::MerchantNotApproved)));

    // 3. Per-tx ceiling exceeded (7_000_000 > 6_000_000) -> REJECTED
    let over_tx_ctx = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.merchant, 7_000_000)],
    );
    let err = f.env.try_invoke_contract_check_auth::<WalletError>(
        &f.wallet_id,
        &payload,
        sig,
        &over_tx_ctx,
    );
    assert_eq!(err, Err(Ok(WalletError::PerTxLimitExceeded)));

    // 4. Daily budget exceeded (5_000_000 + 5_500_000 > 10_000_000) -> REJECTED
    let over_daily_ctx = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.merchant, 5_500_000)],
    );
    let err = f.env.try_invoke_contract_check_auth::<WalletError>(
        &f.wallet_id,
        &payload,
        sig,
        &over_daily_ctx,
    );
    assert_eq!(err, Err(Ok(WalletError::DailyBudgetExceeded)));

    // 5. Rolling window resets after window_ledgers (100 ledgers) -> SUCCEEDS again!
    f.env.ledger().set_sequence_number(1100);
    assert_eq!(f.wallet.spent_in_window(), 0);
    assert_eq!(f.wallet.remaining_budget(), 10_000_000);

    let next_day_ctx = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.merchant, 6_000_000)],
    );
    let res = f.env.try_invoke_contract_check_auth::<WalletError>(
        &f.wallet_id,
        &payload,
        sig,
        &next_day_ctx,
    );
    assert!(res.is_ok(), "spend after rolling window should succeed");
    assert_eq!(f.wallet.spent_in_window(), 6_000_000);
}

#[test]
fn test_mpp_factory_open_tracks_channel_and_allows_topup_and_dispute_exit() {
    let f = setup(10_000_000, 0, 17_280);
    let payload = BytesN::from_array(&f.env, &[7u8; 32]);
    let agent_sig: Val = sign_payload(&f.env, &f.agent_sk, &payload).into_val(&f.env);

    let salt = BytesN::from_array(&f.env, &[9u8; 32]);
    let (_ck_sk, commit_pk) = make_key(&f.env, 3);

    // 1. Open via unapproved factory -> REJECTED
    let fake_factory = Address::generate(&f.env);
    let bad_factory_ctx = Vec::from_array(
        &f.env,
        [make_open_ctx(
            &f.env,
            &fake_factory,
            &salt,
            &f.token_id,
            &f.wallet_id,
            &commit_pk,
            &f.merchant,
            4_000_000,
            10,
        )],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &bad_factory_ctx),
        Err(Ok(WalletError::FactoryNotApproved))
    );

    // 2. Open to unapproved merchant -> REJECTED
    let bad_merch_ctx = Vec::from_array(
        &f.env,
        [make_open_ctx(
            &f.env,
            &f.factory_id,
            &salt,
            &f.token_id,
            &f.wallet_id,
            &commit_pk,
            &f.evil_merchant,
            4_000_000,
            10,
        )],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &bad_merch_ctx),
        Err(Ok(WalletError::MerchantNotApproved))
    );

    // 3. Open via approved factory to approved merchant -> SUCCEEDS & deterministically tracks channel!
    let open_ctx = Vec::from_array(
        &f.env,
        [make_open_ctx(
            &f.env,
            &f.factory_id,
            &salt,
            &f.token_id,
            &f.wallet_id,
            &commit_pk,
            &f.merchant,
            6_000_000,
            10,
        )],
    );
    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &open_ctx)
        .is_ok());
    assert_eq!(f.wallet.spent_in_window(), 6_000_000);

    // Verify deterministic channel address matches real FactoryContract::open!
    f.env.mock_all_auths();
    let sac = StellarAssetClient::new(&f.env, &f.token_id);
    let token = TokenClient::new(&f.env, &f.token_id);
    sac.mint(&f.wallet_id, &10_000_000);

    let factory_client = factory_contract::Client::new(&f.env, &f.factory_id);
    let actual_channel_id = factory_client.open(
        &salt,
        &f.token_id,
        &f.wallet_id,
        &commit_pk,
        &f.merchant,
        &6_000_000,
        &10,
    );
    assert_eq!(
        f.wallet.owned_channel_merchant(&actual_channel_id),
        Some(f.merchant.clone()),
        "deterministic channel address must match actual Factory::open deployment!"
    );
    assert_eq!(token.balance(&actual_channel_id), 6_000_000);
    assert_eq!(token.balance(&f.wallet_id), 4_000_000);

    // 4. Agent top_up on owned channel within remaining budget (+4_000_000 -> total 10_000_000) -> SUCCEEDS
    let topup_ctx = Vec::from_array(
        &f.env,
        [Context::Contract(ContractContext {
            contract: actual_channel_id.clone(),
            fn_name: symbol_short!("top_up"),
            args: (4_000_000i128,).into_val(&f.env),
        })],
    );
    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &topup_ctx)
        .is_ok());
    assert_eq!(f.wallet.remaining_budget(), 0);

    // 5. Further top_up exceeds daily budget -> REJECTED
    let extra_topup_ctx = Vec::from_array(
        &f.env,
        [Context::Contract(ContractContext {
            contract: actual_channel_id.clone(),
            fn_name: symbol_short!("top_up"),
            args: (1i128,).into_val(&f.env),
        })],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &extra_topup_ctx),
        Err(Ok(WalletError::DailyBudgetExceeded))
    );

    // 6. Even with 0 remaining budget, agent CAN unilaterally exit (close_start & refund) on its owned channel!
    let close_start_ctx = Vec::from_array(
        &f.env,
        [Context::Contract(ContractContext {
            contract: actual_channel_id.clone(),
            fn_name: Symbol::new(&f.env, "close_start"),
            args: Vec::new(&f.env),
        })],
    );
    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &close_start_ctx)
        .is_ok());

    let refund_ctx = Vec::from_array(
        &f.env,
        [Context::Contract(ContractContext {
            contract: actual_channel_id.clone(),
            fn_name: symbol_short!("refund"),
            args: Vec::new(&f.env),
        })],
    );
    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &refund_ctx)
        .is_ok());
}

#[test]
fn test_agent_cannot_self_escalate_or_bypass_when_paused_or_revoked() {
    let f = setup(10_000_000, 0, 17_280);
    let payload = BytesN::from_array(&f.env, &[55u8; 32]);
    let agent_sig: Val = sign_payload(&f.env, &f.agent_sk, &payload).into_val(&f.env);
    let owner_sig: Val = sign_payload(&f.env, &f.owner_sk, &payload).into_val(&f.env);

    // 1. Agent tries to raise its own daily budget -> REJECTED
    let self_budget_ctx = Vec::from_array(
        &f.env,
        [Context::Contract(ContractContext {
            contract: f.wallet_id.clone(),
            fn_name: Symbol::new(&f.env, "set_daily_budget"),
            args: (999_999_999i128,).into_val(&f.env),
        })],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &self_budget_ctx),
        Err(Ok(WalletError::ActionNotAllowed))
    );

    // 2. Owner CAN authorize admin action on the wallet
    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, owner_sig, &self_budget_ctx)
        .is_ok());

    // 2b. Agent CANNOT upgrade contract WASM; Owner CAN authorize upgrade()
    let fake_wasm = BytesN::from_array(&f.env, &[0xAB; 32]);
    let upgrade_ctx = Vec::from_array(
        &f.env,
        [Context::Contract(ContractContext {
            contract: f.wallet_id.clone(),
            fn_name: Symbol::new(&f.env, "upgrade"),
            args: (fake_wasm,).into_val(&f.env),
        })],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &upgrade_ctx),
        Err(Ok(WalletError::ActionNotAllowed))
    );
    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, owner_sig, &upgrade_ctx)
        .is_ok());

    // 3. Owner pauses wallet -> Agent spend is immediately blocked (WalletPaused)
    f.env.mock_all_auths();
    f.wallet.set_paused(&true);
    let transfer_ctx = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.merchant, 100)],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &transfer_ctx),
        Err(Ok(WalletError::WalletPaused))
    );

    // 4. Owner unpauses & revokes merchant -> Agent spend to revoked merchant is blocked
    f.wallet.set_paused(&false);
    f.wallet.revoke_merchant(&f.merchant);
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &transfer_ctx),
        Err(Ok(WalletError::MerchantNotApproved))
    );

    // 5. Unknown third-party signer -> UnauthorizedSigner
    let (stranger_sk, _) = make_key(&f.env, 99);
    let stranger_sig: Val = sign_payload(&f.env, &stranger_sk, &payload).into_val(&f.env);
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, stranger_sig, &transfer_ctx),
        Err(Ok(WalletError::UnauthorizedSigner))
    );
}

#[test]
fn test_bundled_multi_transfer_cannot_bypass_daily_budget() {
    let f = setup(10_000_000, 0, 17_280);
    let payload = BytesN::from_array(&f.env, &[88u8; 32]);
    let agent_sig: Val = sign_payload(&f.env, &f.agent_sk, &payload).into_val(&f.env);

    // Two transfers of 6_000_000 each in a single atomic transaction (total 12_000_000 > 10_000_000)
    let bundled_ctx = Vec::from_array(
        &f.env,
        [
            make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.merchant, 6_000_000),
            make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.merchant, 6_000_000),
        ],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &bundled_ctx),
        Err(Ok(WalletError::DailyBudgetExceeded))
    );
    assert_eq!(f.wallet.spent_in_window(), 0);
}

#[test]
fn test_flattened_factory_open_with_constructor_and_transfer_subcontexts() {
    let f = setup(10_000_000, 6_000_000, 17_280);
    let payload = BytesN::from_array(&f.env, &[66u8; 32]);
    let agent_sig: Val = sign_payload(&f.env, &f.agent_sk, &payload).into_val(&f.env);

    let salt = BytesN::from_array(&f.env, &[11u8; 32]);
    let (_ck_sk, commit_pk) = make_key(&f.env, 5);

    // Pre-compute deterministic channel ID just like Factory::open does
    use soroban_sdk::xdr::ToXdr;
    let dep_salt: BytesN<32> = f
        .env
        .crypto()
        .sha256(&crate::DeploymentSaltPreimage(f.wallet_id.clone(), salt.clone()).to_xdr(&f.env))
        .into();
    let expected_channel = f
        .env
        .deployer()
        .with_address(f.factory_id.clone(), dep_salt)
        .deployed_address();

    // Real Soroban flattened auth_contexts for Factory::open: [open, __constructor, token::transfer]
    let flattened_open = Vec::from_array(
        &f.env,
        [
            make_open_ctx(
                &f.env,
                &f.factory_id,
                &salt,
                &f.token_id,
                &f.wallet_id,
                &commit_pk,
                &f.merchant,
                5_000_000,
                10,
            ),
            Context::Contract(ContractContext {
                contract: expected_channel.clone(),
                fn_name: Symbol::new(&f.env, "__constructor"),
                args: (
                    f.token_id.clone(),
                    f.wallet_id.clone(),
                    commit_pk.clone(),
                    f.merchant.clone(),
                    5_000_000i128,
                    10u32,
                )
                    .into_val(&f.env),
            }),
            make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &expected_channel, 5_000_000),
        ],
    );

    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &flattened_open)
        .is_ok());
    // Must be counted ONCE (5_000_000), NOT double-counted (10_000_000)!
    assert_eq!(f.wallet.spent_in_window(), 5_000_000);
    assert_eq!(f.wallet.remaining_budget(), 5_000_000);

    // Piggybacking a second transfer to an unapproved merchant in the same open tx MUST FAIL!
    let piggyback = Vec::from_array(
        &f.env,
        [
            make_open_ctx(
                &f.env,
                &f.factory_id,
                &BytesN::from_array(&f.env, &[12u8; 32]),
                &f.token_id,
                &f.wallet_id,
                &commit_pk,
                &f.merchant,
                1_000_000,
                10,
            ),
            make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.evil_merchant, 100),
        ],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &piggyback),
        Err(Ok(WalletError::MerchantNotApproved))
    );
}

#[test]
fn test_high1_refund_waiting_period_ceiling_and_ctor_matching() {
    let f = setup(10_000_000, 6_000_000, 17_280);
    let payload = BytesN::from_array(&f.env, &[31u8; 32]);
    let agent_sig: Val = sign_payload(&f.env, &f.agent_sk, &payload).into_val(&f.env);
    let salt = BytesN::from_array(&f.env, &[21u8; 32]);
    let (_ck_sk, commit_pk) = make_key(&f.env, 15);
    let (_ck_sk2, other_commit_pk) = make_key(&f.env, 16);

    // 1. refund_waiting_period = u32::MAX (680 years) -> REJECTED (RefundWaitTooLong)
    let freeze_ctx = Vec::from_array(
        &f.env,
        [make_open_ctx(
            &f.env,
            &f.factory_id,
            &salt,
            &f.token_id,
            &f.wallet_id,
            &commit_pk,
            &f.merchant,
            1_000_000,
            u32::MAX,
        )],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &freeze_ctx),
        Err(Ok(WalletError::RefundWaitTooLong))
    );

    // 2. refund_waiting_period = 0 -> REJECTED (RefundWaitTooLong)
    let zero_wait_ctx = Vec::from_array(
        &f.env,
        [make_open_ctx(
            &f.env,
            &f.factory_id,
            &salt,
            &f.token_id,
            &f.wallet_id,
            &commit_pk,
            &f.merchant,
            1_000_000,
            0,
        )],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &zero_wait_ctx),
        Err(Ok(WalletError::RefundWaitTooLong))
    );

    // 3. Mismatched commitment_key or refund_waiting_period in __constructor -> REJECTED (ActionNotAllowed)
    use soroban_sdk::xdr::ToXdr;
    let dep_salt: BytesN<32> = f
        .env
        .crypto()
        .sha256(&crate::DeploymentSaltPreimage(f.wallet_id.clone(), salt.clone()).to_xdr(&f.env))
        .into();
    let expected_channel = f
        .env
        .deployer()
        .with_address(f.factory_id.clone(), dep_salt)
        .deployed_address();

    let tampered_ctor = Vec::from_array(
        &f.env,
        [
            make_open_ctx(
                &f.env,
                &f.factory_id,
                &salt,
                &f.token_id,
                &f.wallet_id,
                &commit_pk,
                &f.merchant,
                1_000_000,
                100,
            ),
            Context::Contract(ContractContext {
                contract: expected_channel,
                fn_name: Symbol::new(&f.env, "__constructor"),
                args: (
                    f.token_id.clone(),
                    f.wallet_id.clone(),
                    other_commit_pk, // tampered!
                    f.merchant.clone(),
                    1_000_000i128,
                    100u32,
                )
                    .into_val(&f.env),
            }),
        ],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &tampered_ctor),
        Err(Ok(WalletError::ActionNotAllowed))
    );
}

#[test]
fn test_high4_per_token_budget_isolation() {
    let f = setup(10_000_000, 10_000_000, 17_280);
    f.env.mock_all_auths();

    // Add a second token (e.g. USDC): R2-HIGH-3 fail-closed (initial budget = 0) until set_token_budget()!
    let (token2_id, _, _) = create_token(&f.env);
    f.wallet.approve_token(&token2_id);
    assert_eq!(f.wallet.token_daily_budget(&token2_id), 0);

    // R2-HIGH-3: Global set_daily_budget/set_max_tx_amount MUST reject on multi-token wallets (no silent no-op)
    assert_eq!(
        f.wallet.try_set_daily_budget(&0),
        Err(Ok(WalletError::MultiTokenPolicyRequired))
    );
    assert_eq!(
        f.wallet.try_set_max_tx_amount(&0),
        Err(Ok(WalletError::MultiTokenPolicyRequired))
    );

    let payload = BytesN::from_array(&f.env, &[44u8; 32]);
    let agent_sig: Val = sign_payload(&f.env, &f.agent_sk, &payload).into_val(&f.env);

    // Before set_token_budget, spending token2 is blocked (DailyBudgetExceeded against 0)
    let t2_before_budget = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &token2_id, &f.wallet_id, &f.merchant, 100)],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &t2_before_budget),
        Err(Ok(WalletError::DailyBudgetExceeded))
    );

    f.wallet.set_token_budget(&token2_id, &2_000_000, &1_500_000);

    // 1. Spend 8_000_000 of token1 -> succeeds (within token1's 10_000_000 budget)
    let t1_ctx = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &f.token_id, &f.wallet_id, &f.merchant, 8_000_000)],
    );
    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &t1_ctx)
        .is_ok());
    assert_eq!(f.wallet.token_spent_in_window(&f.token_id), 8_000_000);
    assert_eq!(f.wallet.token_spent_in_window(&token2_id), 0);

    // 2. Spend 1_600_000 of token2 -> REJECTED (PerTxLimitExceeded for token2's 1_500_000 cap)
    let t2_over_tx = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &token2_id, &f.wallet_id, &f.merchant, 1_600_000)],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &t2_over_tx),
        Err(Ok(WalletError::PerTxLimitExceeded))
    );

    // 3. Spend 1_500_000 of token2 -> succeeds, then +600_000 -> DailyBudgetExceeded (2.1M > 2.0M)
    let t2_ok = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &token2_id, &f.wallet_id, &f.merchant, 1_500_000)],
    );
    assert!(f
        .env
        .try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &t2_ok)
        .is_ok());

    let t2_over_daily = Vec::from_array(
        &f.env,
        [make_transfer_ctx(&f.env, &token2_id, &f.wallet_id, &f.merchant, 600_000)],
    );
    assert_eq!(
        f.env.try_invoke_contract_check_auth::<WalletError>(&f.wallet_id, &payload, agent_sig, &t2_over_daily),
        Err(Ok(WalletError::DailyBudgetExceeded))
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #15)")]
fn test_med2_constructor_rejects_owner_eq_agent() {
    let env = Env::default();
    let (_owner_sk, owner_pk) = make_key(&env, 10);
    let empty: Vec<Address> = Vec::new(&env);
    env.register(
        AgentWallet,
        (&owner_pk, &owner_pk, &1000i128, &0i128, &100u32, &empty, &empty, &empty),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #15)")]
fn test_med2_constructor_rejects_zero_key() {
    let env = Env::default();
    let (_agent_sk, agent_pk) = make_key(&env, 11);
    let zero_pk = BytesN::from_array(&env, &[0u8; 32]);
    let empty: Vec<Address> = Vec::new(&env);
    env.register(
        AgentWallet,
        (&zero_pk, &agent_pk, &1000i128, &0i128, &100u32, &empty, &empty, &empty),
    );
}

#[test]
fn test_med2_set_agent_and_2step_owner_transfer() {
    let env = Env::default();
    let (owner_sk, owner_pk) = make_key(&env, 10);
    let (agent_sk, agent_pk) = make_key(&env, 11);
    let (new_owner_sk, new_owner_pk) = make_key(&env, 12);
    let empty: Vec<Address> = Vec::new(&env);

    // Valid wallet + 2-step owner transfer
    let wallet_id = env.register(
        AgentWallet,
        (&owner_pk, &agent_pk, &1000i128, &0i128, &100u32, &empty, &empty, &empty),
    );
    let wallet = AgentWalletClient::new(&env, &wallet_id);
    env.mock_all_auths();

    // set_agent(owner) rejected
    assert_eq!(wallet.try_set_agent(&owner_pk), Err(Ok(WalletError::InvalidKey)));
    // propose_owner(agent) rejected
    assert_eq!(wallet.try_propose_owner(&agent_pk), Err(Ok(WalletError::InvalidKey)));

    // Valid propose_owner(new_owner_pk)
    wallet.propose_owner(&new_owner_pk);
    assert_eq!(wallet.pending_owner(), Some(new_owner_pk.clone()));

    let payload = BytesN::from_array(&env, &[77u8; 32]);
    let pending_sig: Val = sign_payload(&env, &new_owner_sk, &payload).into_val(&env);
    let agent_sig: Val = sign_payload(&env, &agent_sk, &payload).into_val(&env);

    // Pending owner CANNOT call set_paused (only accept_owner!)
    let pause_ctx = Vec::from_array(
        &env,
        [Context::Contract(ContractContext {
            contract: wallet_id.clone(),
            fn_name: Symbol::new(&env, "set_paused"),
            args: (true,).into_val(&env),
        })],
    );
    assert_eq!(
        env.try_invoke_contract_check_auth::<WalletError>(&wallet_id, &payload, pending_sig, &pause_ctx),
        Err(Ok(WalletError::ActionNotAllowed))
    );

    // Pending owner CAN authorize accept_owner(), agent CANNOT
    let accept_ctx = Vec::from_array(
        &env,
        [Context::Contract(ContractContext {
            contract: wallet_id.clone(),
            fn_name: Symbol::new(&env, "accept_owner"),
            args: Vec::new(&env),
        })],
    );
    assert_eq!(
        env.try_invoke_contract_check_auth::<WalletError>(&wallet_id, &payload, agent_sig, &accept_ctx),
        Err(Ok(WalletError::ActionNotAllowed))
    );
    assert!(env
        .try_invoke_contract_check_auth::<WalletError>(&wallet_id, &payload, pending_sig, &accept_ctx)
        .is_ok());

    wallet.accept_owner();
    assert_eq!(wallet.owner(), new_owner_pk);
    assert_eq!(wallet.pending_owner(), None);
    let _ = owner_sk;
}
