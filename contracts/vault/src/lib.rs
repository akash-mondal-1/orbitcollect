#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    NotInitialized = 1,
    InvalidAmount = 2,
    InsufficientBalance = 3,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Owner,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultInitialized {
    #[topic]
    pub owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnershipTransferred {
    #[topic]
    pub previous_owner: Address,
    #[topic]
    pub new_owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FundsWithdrawn {
    #[topic]
    pub token: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct OrbitCollectVault;

#[contractimpl]
impl OrbitCollectVault {
    /// Initializes the vault with the merchant owner address at deployment time.
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        VaultInitialized { owner }.publish(&env);
    }

    /// Returns the authorized merchant owner address.
    pub fn owner(env: Env) -> Result<Address, VaultError> {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(VaultError::NotInitialized)
    }

    /// Transfers vault ownership to a new merchant address. Requires current owner authorization.
    pub fn transfer_ownership(env: Env, new_owner: Address) -> Result<(), VaultError> {
        let current_owner = Self::owner(env.clone())?;
        current_owner.require_auth();

        env.storage().instance().set(&DataKey::Owner, &new_owner);
        OwnershipTransferred {
            previous_owner: current_owner,
            new_owner,
        }
        .publish(&env);
        Ok(())
    }

    /// Returns the vault's token balance for a given SAC or SEP-41 token contract.
    pub fn balance(env: Env, token: Address) -> i128 {
        let client = token::Client::new(&env, &token);
        client.balance(&env.current_contract_address())
    }

    /// Withdraws `amount` of `token` from this vault to `to`.
    /// Requires authorization from the configured merchant owner.
    pub fn withdraw(env: Env, token: Address, to: Address, amount: i128) -> Result<(), VaultError> {
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let owner = Self::owner(env.clone())?;
        owner.require_auth();

        let client = token::Client::new(&env, &token);
        let contract_addr = env.current_contract_address();
        let current_balance = client.balance(&contract_addr);
        if current_balance < amount {
            return Err(VaultError::InsufficientBalance);
        }

        client.transfer(&contract_addr, &to, &amount);

        FundsWithdrawn { token, to, amount }.publish(&env);
        Ok(())
    }
}

#[cfg(test)]
mod test;
