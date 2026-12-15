#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, MuxedAddress as _},
    token, Env, IntoVal, MuxedAddress,
};

#[test]
fn test_vault_muxed_deposit_and_owner_withdrawal() {
    let env = Env::default();
    env.mock_all_auths();

    let owner = Address::generate(&env);
    let payer1 = Address::generate(&env);
    let payer2 = Address::generate(&env);
    let recipient = Address::generate(&env);
    let token_admin = Address::generate(&env);

    // Deploy a Stellar Asset Contract (mock SAC in test env)
    let sac = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = sac.address();
    let token_admin_client = token::StellarAssetClient::new(&env, &token_id);
    let token_client = token::Client::new(&env, &token_id);

    // Mint tokens to two payers
    token_admin_client.mint(&payer1, &100_000_000); // 10.0000000
    token_admin_client.mint(&payer2, &250_000_000); // 25.0000000

    // Deploy OrbitCollectVault with owner in constructor
    let vault_id = env.register(OrbitCollectVault, (owner.clone(),));
    let vault = OrbitCollectVaultClient::new(&env, &vault_id);

    assert_eq!(vault.owner(), owner);
    assert_eq!(vault.balance(&token_id), 0);

    // Create two distinct muxed contract addresses targeting the same vault
    let muxed_inv_1 = MuxedAddress::new(vault_id.clone(), 1001_u64);
    let muxed_inv_2 = MuxedAddress::new(vault_id.clone(), 1002_u64);

    // Pay to muxed addresses via SAC transfer
    token_client.transfer(&payer1, &muxed_inv_1, &50_000_000);
    token_client.transfer(&payer2, &muxed_inv_2, &75_000_000);

    // Both payments settle at the same base vault contract
    assert_eq!(vault.balance(&token_id), 125_000_000);
    assert_eq!(token_client.balance(&vault_id), 125_000_000);

    // Owner withdraws partial balance
    vault.withdraw(&token_id, &recipient, &100_000_000);

    assert_eq!(vault.balance(&token_id), 25_000_000);
    assert_eq!(token_client.balance(&recipient), 100_000_000);
}

#[test]
#[should_panic(expected = "HostError: Error(Auth, InvalidAction)")]
fn test_withdraw_rejects_unauthorized_caller() {
    let env = Env::default();

    let owner = Address::generate(&env);
    let attacker = Address::generate(&env);
    let token_admin = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();

    let vault_id = env.register(OrbitCollectVault, (owner,));
    let vault = OrbitCollectVaultClient::new(&env, &vault_id);

    // Do NOT mock auths; attacker cannot authorize owner's withdraw
    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &attacker,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &vault_id,
            fn_name: "withdraw",
            args: soroban_sdk::vec![
                &env,
                token_id.to_val(),
                attacker.to_val(),
                100_i128.into_val(&env),
            ],
            sub_invokes: &[],
        },
    }]);

    vault.withdraw(&token_id, &attacker, &100);
}

#[test]
fn test_withdraw_rejects_zero_and_overbalance() {
    let env = Env::default();
    env.mock_all_auths();

    let owner = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();

    let vault_id = env.register(OrbitCollectVault, (owner.clone(),));
    let vault = OrbitCollectVaultClient::new(&env, &vault_id);

    assert_eq!(
        vault.try_withdraw(&token_id, &owner, &0),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        vault.try_withdraw(&token_id, &owner, &-5),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        vault.try_withdraw(&token_id, &owner, &1),
        Err(Ok(VaultError::InsufficientBalance))
    );
}

#[test]
fn test_transfer_ownership_and_new_owner_withdraw() {
    let env = Env::default();
    env.mock_all_auths();

    let owner1 = Address::generate(&env);
    let owner2 = Address::generate(&env);
    let payer = Address::generate(&env);
    let token_admin = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_admin_client = token::StellarAssetClient::new(&env, &token_id);
    let token_client = token::Client::new(&env, &token_id);

    token_admin_client.mint(&payer, &50_000_000);

    let vault_id = env.register(OrbitCollectVault, (owner1.clone(),));
    let vault = OrbitCollectVaultClient::new(&env, &vault_id);

    let muxed = MuxedAddress::new(vault_id.clone(), 42_u64);
    token_client.transfer(&payer, &muxed, &50_000_000);

    vault.transfer_ownership(&owner2);
    assert_eq!(vault.owner(), owner2);

    vault.withdraw(&token_id, &owner2, &50_000_000);
    assert_eq!(vault.balance(&token_id), 0);
    assert_eq!(token_client.balance(&owner2), 50_000_000);
}

#[test]
#[should_panic(expected = "HostError: Error(Auth, InvalidAction)")]
fn test_transfer_ownership_rejects_non_owner() {
    let env = Env::default();
    let owner = Address::generate(&env);
    let attacker = Address::generate(&env);

    let vault_id = env.register(OrbitCollectVault, (owner,));
    let vault = OrbitCollectVaultClient::new(&env, &vault_id);

    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &attacker,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &vault_id,
            fn_name: "transfer_ownership",
            args: soroban_sdk::vec![&env, attacker.to_val()],
            sub_invokes: &[],
        },
    }]);

    vault.transfer_ownership(&attacker);
}
