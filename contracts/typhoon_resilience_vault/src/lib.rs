#![no_std]
pub mod verifier;

use soroban_sdk::{
    contract, contractimpl, contracttype, contracterror, xdr::ToXdr, Address, Env, IntoVal, Symbol, log, token, Vec, BytesN, Bytes, U256
};
use verifier::{Groth16Proof, Groth16VerifyingKey};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    NotVerified = 4,
    PolicyNotActive = 5,
    ThresholdNotMet = 6,
    InvalidAmount = 7,
    InsufficientLiquidity = 8,
    NoConsensus = 9,
    Overflow = 10,
    InsufficientSignatures = 11,
    NoParametricBands = 12,
    LoanCapExceeded = 13,
    PolicyAlreadyUsed = 14,
    CoverageCapExceeded = 15,
    ZkNotConfigured = 16,
    InvalidProof = 17,
    RegionLockedOut = 18,        // subscribe rejected: region has an active storm alert
    PolicyInWaitingPeriod = 19,  // claim rejected: consensus predates the policy's waiting period
    AlertNotFound = 20,          // clear_storm_alert: no alert stored for the region
    GuardianNotSet = 21,         // guardian action attempted before set_guardians
    PayoutHeld = 22,             // consensus is inside its dispute window
    PayoutCancelled = 23,        // the guardians cancelled this consensus
    HoldNotFound = 24,           // no hold stored for this typhoon and region
    HoldNotCancellable = 25,     // hold already cancelled, or already released
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct AdminMultisig {
    pub keys: Vec<BytesN<32>>,
    pub threshold: u32,
}

/// Co-op guardian multisig. Separate from the admin multisig: it can only
/// set/clear storm alerts and cancel held payouts, never move funds.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct GuardianMultisig {
    pub keys: Vec<BytesN<32>>,
    pub threshold: u32,
}

/// An active "approaching storm" lock-out for one region.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct StormAlert {
    pub typhoon_id: Symbol,
    pub set_at: u64,
    pub expires_at: u64,
    pub set_by: Address,
}

/// The dispute window of one consensus. Fixed when consensus is reached: a
/// later change of the window length never moves `release_at`.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct ConsensusHold {
    pub release_at: u64,
    pub cancelled: bool,
    pub created_at: u64,
    /// Set by `finalize_hold` so `hold_released` is emitted once. Informational:
    /// claims never read it.
    pub released: bool,
}

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    PersistentPool(Address),            // Institutional persistent pool metrics
    TempTicket(Address),                // Short-lived temporary consumer allocation tickets
    AdminMultisig,                      // Institutional Governance multisig
    AdminNonce,                         // Monotonic nonce for admin multisig replay protection (u64)
    XlmToken,                           // Stellar native asset (XLM) contract address
    QuorumThreshold,                    // Quorum threshold (u32)
    Oracle(Address),                    // Oracle authorization status
    SingleOracle,                       // Mainnet single authorized oracle address
    IsMainnetMode,                      // Boolean indicator for Mainnet production mode
    Verified(Address),                  // Farmer RSBSA verification status
    SubsidyBalance,                     // Donor premium subsidy pool balance (i128)
    TotalReinsuranceShares,             // Total reinsurance shares issued (i128)
    TotalReinsuranceDeposited,          // Total reinsurance XLM deposited (i128)
    TotalOutstandingCoverage,           // Sum of all active policy payout_amounts (i128) — solvency liability tracker
    LpShares(Address),                  // Reinsurance shares balance of an LP (i128)
    Policy(Address, Symbol, Symbol),    // Policy details: (farmer, farm_id, season) -> Policy
    FarmList(Address),                  // List of farm IDs for a farmer
    Report(Symbol, Symbol, Address),    // Damage report: (typhoon_id, region, oracle) -> damage_percentage (u32)
    ReportedOracles(Symbol, Symbol),    // List of oracles that have reported: (typhoon_id, region) -> Vec<Address>
    ConsensusDamagePercentage(Symbol, Symbol), // Calculated consensus damage percentage: (typhoon_id, region) -> u32
    ConsensusReached(Symbol, Symbol),   // Whether consensus is reached: (typhoon_id, region) -> bool
    DaoAddress,                         // Address of the DAO contract
    RiskZoneMultiplier(Symbol),         // Premium multiplier per zone (region) -> u32
    MicroLoan(Address, Symbol),         // Microloan details: (farmer, loan_id) -> MicroLoan
    FarmerOutstandingPrincipal(Address),// Total unrepaid loan principal per farmer (i128)
    ParametricBands(Symbol),            // region -> Vec<PayoutBand>
    OracleWindSpeed(Symbol, Symbol),    // Raw wind speed reported by Oracle: (typhoon_id, region) -> u32
    SolvencyCapBps,                     // DAO-adjustable max coverage ratio (basis points, u32)
    ZkVerifyingKey,                     // Groth16 VK for the weather_threshold circuit
    OracleZkKeyHash(Address),           // Poseidon(Ax, Ay) of the oracle's EdDSA signing key (U256)
    NoirVerifier,                       // UltraHonk verifier contract for the Noir weather circuit
    // --- Month 2 / Week 1: approaching-storm lock-out (append-only) ---
    StormAlert(Symbol),                 // region -> StormAlert (persistent)
    WaitingPeriodSecs,                  // Policy waiting period in seconds (u64, instance); unset = 72h
    PolicyActiveFrom(Address, Symbol, Symbol), // (farmer, farm_id, season) -> unix ts the policy becomes payout-eligible (u64)
    ConsensusAt(Symbol, Symbol),        // (typhoon_id, region) -> unix ts consensus was reached (u64)
    GuardianMultisig,                   // GuardianMultisig (instance)
    GuardianNonce,                      // Monotonic nonce for guardian replay protection (u64, instance)
    // --- Month 2 / Week 2: payout circuit breaker (append-only) ---
    ConsensusHold(Symbol, Symbol),      // (typhoon_id, region) -> ConsensusHold (persistent)
    DisputeWindowSecs,                  // Dispute window in seconds (u64, instance); unset = 24h
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct PayoutBand {
    pub min_wind_speed: u32,
    pub payout_percentage: u32,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Policy {
    pub farm_id: Symbol,
    pub region: Symbol,
    pub season: Symbol,
    pub premium: i128,
    pub payout_amount: i128,
    pub is_active: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct MicroLoan {
    pub farmer: Address,
    pub amount: i128,
    pub yield_prediction: u32,
    pub repaid: i128,
    pub is_active: bool,
}

const SCALE: u128 = 10_000_000;
const PERSISTENT_TTL_THRESHOLD: u32 = 1_728_000; // ~100 days
const PERSISTENT_TTL_EXTEND: u32 = 3_456_000;    // ~200 days
const TEMP_TTL_THRESHOLD: u32 = 172_800;         // ~10 days
const TEMP_TTL_EXTEND: u32 = 345_600;            // ~20 days

/// Public inputs of the weather_threshold circuit:
/// [oracle_key_hash, typhoon_id, region_id, wind_floor, damage_percentage]
const ZK_PUBLIC_INPUTS: u32 = 5;

/// Maximum per-farmer outstanding loan principal as a fraction of pool (20% = 2000 bps)
const MAX_FARMER_LOAN_BPS: i128 = 2_000;

/// Default policy waiting period when `WaitingPeriodSecs` is unset: 72 hours.
const DEFAULT_WAITING_PERIOD_SECS: u64 = 259_200;
/// Upper bound the admin may set, so a typo cannot lock payouts out for good: 30 days.
const MAX_WAITING_PERIOD_SECS: u64 = 2_592_000;
/// A storm alert may be set at most 14 days ahead, so a stuck alert self-expires.
const MAX_ALERT_DURATION_SECS: u64 = 1_209_600;

/// Default dispute window when `DisputeWindowSecs` is unset: 24 hours.
const DEFAULT_DISPUTE_WINDOW_SECS: u64 = 86_400;
/// Dispute window bounds on every network: it can never be switched off, and
/// can never hold a payout for more than 7 days.
const MIN_DISPUTE_WINDOW_SECS: u64 = 60;
const MAX_DISPUTE_WINDOW_SECS: u64 = 604_800;

pub fn bump_persistent(env: &Env, key: &DataKey) {
    env.storage().persistent().extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND);
}

/// Maps a Symbol to a BN254 scalar for use as a circuit public input:
/// `sha256(XDR(ScVal::Symbol))` with the top byte zeroed, so the value is
/// always below the field modulus. The oracle uses the same encoding.
pub fn symbol_to_field(env: &Env, symbol: &Symbol) -> U256 {
    let mut digest = env.crypto().sha256(&symbol.clone().to_xdr(env)).to_array();
    digest[0] = 0;
    U256::from_be_bytes(env, &Bytes::from_array(env, &digest))
}

pub fn bump_temporary(env: &Env, key: &DataKey) {
    env.storage().temporary().extend_ttl(key, TEMP_TTL_THRESHOLD, TEMP_TTL_EXTEND);
}

/// Require a valid admin multisig authorization for the given function.
///
/// # Security properties
///
/// **Message binding** — the contract constructs the signed message itself:
///   `sha256( nonce_be_8_bytes || fn_name_bytes || sha256(args_xdr) )`
/// The caller supplies only the signatures. `fn_name_bytes` is a static byte
/// literal embedded at each call site and `args_xdr` is the XDR of the tuple of
/// that call's other arguments, so a signature approves one function with
/// exactly the values the signer saw, and nothing else.
///
/// **Replay protection** — `AdminNonce` is a monotonically increasing u64
/// stored in instance storage. It is incremented after every successful auth
/// call, so each signature is valid at most once.
///
/// **Signer deduplication** — the function maintains a `seen_keys` list and
/// skips any public key that has already been counted in this invocation,
/// preventing a single key from inflating the verified count.
pub fn require_multisig_auth(
    env: &Env,
    fn_name_bytes: &[u8],
    args_xdr: Bytes,
    signatures: Vec<(BytesN<32>, BytesN<64>)>,
) -> Result<(), Error> {
    let multisig: AdminMultisig = env
        .storage()
        .instance()
        .get(&DataKey::AdminMultisig)
        .ok_or(Error::NotInitialized)?;

    // Fail closed: a zero threshold would accept an empty signature list.
    if multisig.threshold == 0 {
        return Err(Error::Unauthorized);
    }

    // Read the current nonce. Every successful call increments it, so each
    // signed message is valid for exactly one invocation.
    let nonce: u64 = env
        .storage()
        .instance()
        .get(&DataKey::AdminNonce)
        .unwrap_or(0u64);

    // Construct the expected message: nonce (8 bytes BE) || fn_name || sha256(args)
    let nonce_bytes: [u8; 8] = nonce.to_be_bytes();
    let mut msg = Bytes::from_slice(env, &nonce_bytes);
    msg.append(&Bytes::from_slice(env, fn_name_bytes));
    msg.append(&env.crypto().sha256(&args_xdr).into());
    let msg_hash: BytesN<32> = env.crypto().sha256(&msg).into();

    // Verify signatures, deduplicating by public key.
    let mut seen_keys: Vec<BytesN<32>> = Vec::new(env);
    let mut verified_count: u32 = 0;

    for i in 0..signatures.len() {
        let (pub_key, sig) = signatures.get(i).unwrap();

        // --- Deduplication: skip keys we have already counted ---
        let mut already_seen = false;
        for j in 0..seen_keys.len() {
            if seen_keys.get(j).unwrap() == pub_key {
                already_seen = true;
                break;
            }
        }
        if already_seen {
            continue;
        }

        // --- Authorization: verify the key is a registered admin key ---
        let mut is_authorized = false;
        for j in 0..multisig.keys.len() {
            if multisig.keys.get(j).unwrap() == pub_key {
                is_authorized = true;
                break;
            }
        }

        if is_authorized {
            // ed25519_verify panics on failure, which aborts the transaction.
            env.crypto().ed25519_verify(&pub_key, &msg_hash.clone().into(), &sig);
            seen_keys.push_back(pub_key);
            verified_count += 1;
        }
    }

    if verified_count < multisig.threshold {
        return Err(Error::InsufficientSignatures);
    }

    // Advance the nonce so these signatures cannot be replayed.
    env.storage()
        .instance()
        .set(&DataKey::AdminNonce, &(nonce + 1));

    Ok(())
}

/// Require a valid guardian multisig authorization.
///
/// Signed message: `sha256( guardian_nonce_be_8 || fn_name || args )` where
/// `args` is the XDR of the call's arguments, so a guardian signature is bound to the exact call it approves (a signature for
/// region X cannot be replayed for region Y).
///
/// Stricter than `require_multisig_auth`: a duplicate pubkey or a pubkey that
/// is not a guardian is an error (`Unauthorized`), not silently skipped.
/// Fewer than `threshold` signatures -> `InsufficientSignatures`.
/// No guardians configured -> `GuardianNotSet`. The nonce advances on success.
pub fn require_guardian_auth(
    env: &Env,
    fn_name: &[u8],
    args: Bytes,
    signatures: Vec<(BytesN<32>, BytesN<64>)>,
) -> Result<(), Error> {
    let guardians: GuardianMultisig = env
        .storage()
        .instance()
        .get(&DataKey::GuardianMultisig)
        .ok_or(Error::GuardianNotSet)?;

    // Fail closed on a corrupt zero threshold.
    if guardians.threshold == 0 {
        return Err(Error::GuardianNotSet);
    }

    let nonce: u64 = get_guardian_nonce(env);
    let mut msg = Bytes::from_slice(env, &nonce.to_be_bytes());
    msg.append(&Bytes::from_slice(env, fn_name));
    msg.append(&args);
    let msg_hash: BytesN<32> = env.crypto().sha256(&msg).into();

    let mut seen: Vec<BytesN<32>> = Vec::new(env);
    for i in 0..signatures.len() {
        let (pub_key, sig) = signatures.get(i).unwrap();
        if seen.contains(&pub_key) || !guardians.keys.contains(&pub_key) {
            return Err(Error::Unauthorized);
        }
        // ed25519_verify panics on a bad signature, aborting the transaction.
        env.crypto().ed25519_verify(&pub_key, &msg_hash.clone().into(), &sig);
        seen.push_back(pub_key);
    }

    if seen.len() < guardians.threshold {
        return Err(Error::InsufficientSignatures);
    }

    env.storage().instance().set(&DataKey::GuardianNonce, &(nonce + 1));
    Ok(())
}

/// Current guardian nonce; off-chain signers include it in the signed message.
pub fn get_guardian_nonce(env: &Env) -> u64 {
    env.storage().instance().get(&DataKey::GuardianNonce).unwrap_or(0u64)
}

/// Oracle authorisation shared by report submission and storm alerts.
/// Mainnet accepts only the configured single oracle; testnet accepts any
/// oracle flagged active via `set_oracle`.
pub fn require_active_oracle(env: &Env, oracle: &Address) -> Result<(), Error> {
    let is_mainnet: bool = env.storage().instance().get(&DataKey::IsMainnetMode).unwrap_or(false);
    if is_mainnet {
        let single_oracle: Address = env.storage().instance().get(&DataKey::SingleOracle).ok_or(Error::NotInitialized)?;
        if *oracle != single_oracle {
            return Err(Error::Unauthorized);
        }
    } else {
        let is_active: bool = env.storage().persistent().get(&DataKey::Oracle(oracle.clone())).unwrap_or(false);
        if !is_active {
            return Err(Error::Unauthorized);
        }
    }
    Ok(())
}

/// Length of the dispute window applied to new consensus, in seconds.
fn dispute_window(env: &Env) -> u64 {
    env.storage().instance().get(&DataKey::DisputeWindowSecs).unwrap_or(DEFAULT_DISPUTE_WINDOW_SECS)
}

/// Store a new dispute window. Only consensus reached afterwards uses it.
fn store_dispute_window(env: &Env, secs: u64) -> Result<(), Error> {
    if !(MIN_DISPUTE_WINDOW_SECS..=MAX_DISPUTE_WINDOW_SECS).contains(&secs) {
        return Err(Error::InvalidAmount);
    }
    env.storage().instance().set(&DataKey::DisputeWindowSecs, &secs);
    Ok(())
}

/// Hold a consensus that was just reached: claims stay blocked until
/// `release_at`, then open by themselves (`claim_gate` compares timestamps).
fn create_hold(env: &Env, typhoon_id: &Symbol, region: &Symbol) -> Result<(), Error> {
    let now = env.ledger().timestamp();
    let release_at = now.checked_add(dispute_window(env)).ok_or(Error::Overflow)?;
    let key = DataKey::ConsensusHold(typhoon_id.clone(), region.clone());
    env.storage().persistent().set(&key, &ConsensusHold { release_at, cancelled: false, created_at: now, released: false });
    bump_persistent(env, &key);
    env.events().publish((Symbol::new(env, "hold_created"), typhoon_id.clone(), region.clone()), release_at);
    Ok(())
}

/// Let oracles report again after a cancel: if this consensus was cancelled,
/// remove everything it left behind, so nothing from the cancelled round can
/// count towards the new one. Callers must have authorised the oracle first.
fn clear_cancelled_consensus(env: &Env, typhoon_id: &Symbol, region: &Symbol) {
    let storage = env.storage().persistent();
    let pair = (typhoon_id.clone(), region.clone());
    let hold_key = DataKey::ConsensusHold(pair.0.clone(), pair.1.clone());
    if !storage.get::<_, ConsensusHold>(&hold_key).is_some_and(|h| h.cancelled) {
        return;
    }
    let reported_key = DataKey::ReportedOracles(pair.0.clone(), pair.1.clone());
    let reported: Vec<Address> = storage.get(&reported_key).unwrap_or(Vec::new(env));
    for oracle in reported.iter() {
        storage.remove(&DataKey::Report(pair.0.clone(), pair.1.clone(), oracle));
    }
    storage.remove(&reported_key);
    storage.remove(&DataKey::ConsensusReached(pair.0.clone(), pair.1.clone()));
    storage.remove(&DataKey::ConsensusDamagePercentage(pair.0.clone(), pair.1.clone()));
    storage.remove(&DataKey::OracleWindSpeed(pair.0.clone(), pair.1.clone()));
    storage.remove(&DataKey::ConsensusAt(pair.0, pair.1));
    storage.remove(&hold_key);
}

/// The one rule deciding whether a consensus can be claimed, shared by
/// `claim_payout` and `is_claimable`. Consensus reached before holds existed
/// has no hold and stays claimable.
fn claim_gate(env: &Env, typhoon_id: &Symbol, region: &Symbol) -> Result<(), Error> {
    let reached: bool = env.storage().persistent().get(&DataKey::ConsensusReached(typhoon_id.clone(), region.clone())).unwrap_or(false);
    if !reached {
        return Err(Error::NoConsensus);
    }
    let hold: Option<ConsensusHold> = env.storage().persistent().get(&DataKey::ConsensusHold(typhoon_id.clone(), region.clone()));
    match hold {
        Some(h) if h.cancelled => Err(Error::PayoutCancelled),
        Some(h) if env.ledger().timestamp() < h.release_at => Err(Error::PayoutHeld),
        _ => Ok(()),
    }
}

/// A multisig needs at least one signer and cannot require more signers than it has keys.
fn validate_multisig(keys: &Vec<BytesN<32>>, threshold: u32) -> Result<(), Error> {
    if threshold == 0 || threshold > keys.len() {
        return Err(Error::InsufficientSignatures);
    }
    Ok(())
}

/// Returns the current admin nonce. Callers use this to construct the
/// message they must sign: `sha256(nonce_be_8_bytes || fn_name_bytes || sha256(args_xdr))`.
pub fn get_admin_nonce(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::AdminNonce)
        .unwrap_or(0u64)
}

pub fn calculate_compound_yield(
    principal: u128,
    rate_scaled: u128,
    compounds_per_year: u128,
    elapsed_seconds: u64
) -> Result<u128, Error> {
    let t_years_scaled = (elapsed_seconds as u128 * SCALE) / 31_536_000;
    let nt = (compounds_per_year * t_years_scaled) / SCALE;

    let mut amount = principal;
    let r_over_n = rate_scaled / compounds_per_year;

    for _ in 0..nt {
        let interest = (amount * r_over_n) / SCALE;
        amount = amount.checked_add(interest).ok_or(Error::Overflow)?;
    }

    Ok(amount)
}

#[contract]
pub struct TyphoonVault;

#[contractimpl]
impl TyphoonVault {
    /// Initialize the contract with admin, token address, oracle parameters, and mainnet/testnet flag
    pub fn initialize(
        env: Env,
        admin_keys: Vec<BytesN<32>>,
        admin_threshold: u32,
        xlm_token: Address,
        quorum: u32,
        is_mainnet_mode: bool,
        single_oracle: Address
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::AdminMultisig) {
            return Err(Error::AlreadyInitialized);
        }
        validate_multisig(&admin_keys, admin_threshold)?;

        let multisig = AdminMultisig { keys: admin_keys, threshold: admin_threshold };
        env.storage().instance().set(&DataKey::AdminMultisig, &multisig);
        env.storage().instance().set(&DataKey::AdminNonce, &0u64);
        env.storage().instance().set(&DataKey::XlmToken, &xlm_token);
        env.storage().instance().set(&DataKey::QuorumThreshold, &quorum);
        env.storage().instance().set(&DataKey::IsMainnetMode, &is_mainnet_mode);
        env.storage().instance().set(&DataKey::SingleOracle, &single_oracle);

        env.storage().instance().set(&DataKey::SubsidyBalance, &0i128);
        env.storage().instance().set(&DataKey::TotalReinsuranceShares, &0i128);
        env.storage().instance().set(&DataKey::TotalReinsuranceDeposited, &0i128);

        log!(&env, "Initialized vault. Mainnet mode:", is_mainnet_mode);
        Ok(())
    }

    /// Check if contract is initialized
    pub fn is_initialized(env: Env) -> bool {
        env.storage().instance().has(&DataKey::AdminMultisig)
    }

    /// Check if running in mainnet mode
    pub fn is_mainnet_mode(env: Env) -> bool {
        env.storage().instance().get(&DataKey::IsMainnetMode).unwrap_or(false)
    }

    /// Returns the current admin nonce. Off-chain signers call this to learn
    /// which nonce to include in the message they sign.
    pub fn admin_nonce(env: Env) -> u64 {
        get_admin_nonce(&env)
    }

    // --- Guardian multisig ---

    /// Set the guardian multisig (ADMIN multisig only).
    ///
    /// The admin signature is bound to the new keys and threshold: signers
    /// sign `sha256( admin_nonce_be_8 || b"set_guardians" || sha256(xdr((keys, threshold))) )`,
    /// so a captured signature cannot install different guardians.
    pub fn set_guardians(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, keys: Vec<BytesN<32>>, threshold: u32) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_guardians", (keys.clone(), threshold).to_xdr(&env), signatures)?;

        validate_multisig(&keys, threshold)?;
        // Duplicate keys would let one signer count once but inflate key-set size.
        for i in 0..keys.len() {
            for j in (i + 1)..keys.len() {
                if keys.get(i).unwrap() == keys.get(j).unwrap() {
                    return Err(Error::InvalidAmount);
                }
            }
        }

        env.storage().instance().set(&DataKey::GuardianMultisig, &GuardianMultisig { keys: keys.clone(), threshold });
        env.events().publish((Symbol::new(&env, "guardians_set"),), (keys.len(), threshold));
        Ok(())
    }

    pub fn get_guardians(env: Env) -> Option<GuardianMultisig> {
        env.storage().instance().get(&DataKey::GuardianMultisig)
    }

    pub fn get_guardian_nonce(env: Env) -> u64 {
        get_guardian_nonce(&env)
    }

    // --- Storm alerts (approaching-storm lock-out) ---

    /// The active storm alert for a region, or None if there is none or it has
    /// expired. Expired alerts are treated as absent everywhere.
    pub fn get_storm_alert(env: Env, region: Symbol) -> Option<StormAlert> {
        let alert: StormAlert = env.storage().persistent().get(&DataKey::StormAlert(region))?;
        if alert.expires_at <= env.ledger().timestamp() {
            return None;
        }
        Some(alert)
    }

    /// Oracle: raise a storm alert for a region. While it is active `subscribe`
    /// rejects that region. `expires_at` must be in the future and at most 14
    /// days ahead, so a forgotten alert cannot lock a region indefinitely.
    /// Setting again overwrites (extends or shortens) the existing alert.
    pub fn set_storm_alert(env: Env, oracle: Address, region: Symbol, typhoon_id: Symbol, expires_at: u64) -> Result<(), Error> {
        oracle.require_auth();
        require_active_oracle(&env, &oracle)?;
        Self::store_storm_alert(&env, oracle, region, typhoon_id, expires_at)
    }

    /// Oracle: lift a region's storm alert. Fails with AlertNotFound when no
    /// alert is stored; an expired-but-unremoved alert can still be cleared.
    pub fn clear_storm_alert(env: Env, oracle: Address, region: Symbol) -> Result<(), Error> {
        oracle.require_auth();
        require_active_oracle(&env, &oracle)?;
        Self::remove_storm_alert(&env, region)
    }

    /// Guardian backup: raise a storm alert. Needs the guardian threshold of
    /// signatures over `sha256(guardian_nonce_be_8 || b"guardian_set_storm_alert"
    /// || xdr((region, typhoon_id, expires_at)))`. Guardians hold no address, so
    /// `set_by` records the vault contract itself. No effect on funds.
    pub fn guardian_set_storm_alert(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, region: Symbol, typhoon_id: Symbol, expires_at: u64) -> Result<(), Error> {
        let args = (region.clone(), typhoon_id.clone(), expires_at).to_xdr(&env);
        require_guardian_auth(&env, b"guardian_set_storm_alert", args, signatures)?;
        let set_by = env.current_contract_address();
        Self::store_storm_alert(&env, set_by, region, typhoon_id, expires_at)
    }

    /// Guardian backup: lift a storm alert. Signed message is
    /// `sha256(guardian_nonce_be_8 || b"guardian_clear_storm_alert" || xdr((region,)))`.
    pub fn guardian_clear_storm_alert(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, region: Symbol) -> Result<(), Error> {
        let args = (region.clone(),).to_xdr(&env);
        require_guardian_auth(&env, b"guardian_clear_storm_alert", args, signatures)?;
        Self::remove_storm_alert(&env, region)
    }

    /// Guardian circuit breaker: cancel a held consensus before it releases.
    /// Signed message is `sha256(guardian_nonce_be_8 || b"guardian_cancel_hold"
    /// || xdr((typhoon_id, region)))`.
    ///
    /// Only flips the hold's `cancelled` flag: no token moves and no policy
    /// changes. Once the window has ended the guardians have no say.
    pub fn guardian_cancel_hold(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, typhoon_id: Symbol, region: Symbol) -> Result<(), Error> {
        let args = (typhoon_id.clone(), region.clone()).to_xdr(&env);
        require_guardian_auth(&env, b"guardian_cancel_hold", args, signatures)?;

        let key = DataKey::ConsensusHold(typhoon_id.clone(), region.clone());
        let mut hold: ConsensusHold = env.storage().persistent().get(&key).ok_or(Error::HoldNotFound)?;
        if hold.cancelled || env.ledger().timestamp() >= hold.release_at {
            return Err(Error::HoldNotCancellable);
        }
        hold.cancelled = true;
        env.storage().persistent().set(&key, &hold);
        bump_persistent(&env, &key);
        env.events().publish((Symbol::new(&env, "hold_cancelled"), typhoon_id, region), env.ledger().timestamp());
        Ok(())
    }

    /// Announce that a hold's window has ended (anyone may call). Emits
    /// `hold_released` once per hold, for indexers; a repeat call succeeds
    /// silently. Claims open without it.
    pub fn finalize_hold(env: Env, typhoon_id: Symbol, region: Symbol) -> Result<(), Error> {
        let key = DataKey::ConsensusHold(typhoon_id.clone(), region.clone());
        let mut hold: ConsensusHold = env.storage().persistent().get(&key).ok_or(Error::HoldNotFound)?;
        if hold.cancelled {
            return Err(Error::PayoutCancelled);
        }
        if env.ledger().timestamp() < hold.release_at {
            return Err(Error::PayoutHeld);
        }
        if !hold.released {
            hold.released = true;
            env.storage().persistent().set(&key, &hold);
            env.events().publish((Symbol::new(&env, "hold_released"), typhoon_id, region), hold.release_at);
        }
        Ok(())
    }

    fn store_storm_alert(env: &Env, set_by: Address, region: Symbol, typhoon_id: Symbol, expires_at: u64) -> Result<(), Error> {
        let now = env.ledger().timestamp();
        if expires_at <= now || expires_at > now.saturating_add(MAX_ALERT_DURATION_SECS) {
            return Err(Error::InvalidAmount);
        }
        let key = DataKey::StormAlert(region.clone());
        let alert = StormAlert { typhoon_id: typhoon_id.clone(), set_at: now, expires_at, set_by };
        env.storage().persistent().set(&key, &alert);
        bump_persistent(env, &key);
        env.events().publish((Symbol::new(env, "storm_alert_set"), region), (typhoon_id, expires_at));
        Ok(())
    }

    fn remove_storm_alert(env: &Env, region: Symbol) -> Result<(), Error> {
        let key = DataKey::StormAlert(region.clone());
        if !env.storage().persistent().has(&key) {
            return Err(Error::AlertNotFound);
        }
        env.storage().persistent().remove(&key);
        env.events().publish((Symbol::new(env, "storm_alert_cleared"), region), ());
        Ok(())
    }

    // --- Governance & Admin Functions ---

    /// Replace the admin key set and threshold.
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"rotate_admin_multisig" || sha256(xdr((keys, threshold))) )`
    ///
    /// Vaults initialized before threshold validation existed may hold a
    /// zero-threshold multisig, which accepted any admin call. That state can
    /// be repaired once without signatures; every later rotation needs the
    /// configured quorum.
    pub fn rotate_admin_multisig(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, keys: Vec<BytesN<32>>, threshold: u32) -> Result<(), Error> {
        let current: AdminMultisig = env.storage().instance().get(&DataKey::AdminMultisig).ok_or(Error::NotInitialized)?;
        if current.threshold == 0 {
            let nonce = get_admin_nonce(&env);
            env.storage().instance().set(&DataKey::AdminNonce, &(nonce + 1));
        } else {
            require_multisig_auth(&env, b"rotate_admin_multisig", (keys.clone(), threshold).to_xdr(&env), signatures)?;
        }
        validate_multisig(&keys, threshold)?;

        env.storage().instance().set(&DataKey::AdminMultisig, &AdminMultisig { keys, threshold });
        log!(&env, "Admin multisig rotated. Threshold:", threshold);
        Ok(())
    }

    pub fn get_admin_multisig(env: Env) -> Option<AdminMultisig> {
        env.storage().instance().get(&DataKey::AdminMultisig)
    }

    /// Set the active status of a weather oracle (Testnet consensus)
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"set_oracle" || sha256(xdr((oracle, is_active))) )`
    /// where `nonce` is the value returned by `admin_nonce()`.
    pub fn set_oracle(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, oracle: Address, is_active: bool) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_oracle", (oracle.clone(), is_active).to_xdr(&env), signatures)?;

        env.storage().persistent().set(&DataKey::Oracle(oracle.clone()), &is_active);
        log!(&env, "Oracle status updated", oracle, is_active);
        Ok(())
    }

    /// Set the single authorized oracle (Mainnet mode)
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"set_single_oracle" || sha256(xdr((single_oracle,))) )`
    pub fn set_single_oracle(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, single_oracle: Address) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_single_oracle", (single_oracle.clone(),).to_xdr(&env), signatures)?;

        env.storage().instance().set(&DataKey::SingleOracle, &single_oracle);
        log!(&env, "Single oracle updated for mainnet", single_oracle);
        Ok(())
    }

    /// Install the Groth16 verifying key for the weather_threshold circuit.
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"set_zk_verifying_key" || sha256(xdr((vk,))) )`
    pub fn set_zk_verifying_key(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, vk: Groth16VerifyingKey) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_zk_verifying_key", (vk.clone(),).to_xdr(&env), signatures)?;

        // One IC point per public input, plus IC[0].
        if vk.ic.len() != ZK_PUBLIC_INPUTS + 1 {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().set(&DataKey::ZkVerifyingKey, &vk);
        log!(&env, "ZK verifying key installed");
        Ok(())
    }

    pub fn get_zk_verifying_key(env: Env) -> Option<Groth16VerifyingKey> {
        env.storage().instance().get(&DataKey::ZkVerifyingKey)
    }

    /// Bind an oracle address to the Poseidon hash of its EdDSA signing key.
    /// ZK reports from that oracle must be signed by this key.
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"set_oracle_zk_key" || sha256(xdr((oracle, key_hash))) )`
    pub fn set_oracle_zk_key(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, oracle: Address, key_hash: U256) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_oracle_zk_key", (oracle.clone(), key_hash.clone()).to_xdr(&env), signatures)?;

        env.storage().persistent().set(&DataKey::OracleZkKeyHash(oracle.clone()), &key_hash);
        bump_persistent(&env, &DataKey::OracleZkKeyHash(oracle.clone()));
        log!(&env, "Oracle ZK key registered", oracle);
        Ok(())
    }

    pub fn get_oracle_zk_key(env: Env, oracle: Address) -> Option<U256> {
        env.storage().persistent().get(&DataKey::OracleZkKeyHash(oracle))
    }

    /// Set the UltraHonk verifier contract (`contracts/noir_verifier`) that
    /// checks proofs of the Noir weather circuit. Its verification key is
    /// fixed at deployment, so pointing the vault at it pins the circuit.
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"set_noir_verifier" || sha256(xdr((verifier,))) )`
    pub fn set_noir_verifier(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, verifier: Address) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_noir_verifier", (verifier.clone(),).to_xdr(&env), signatures)?;
        env.storage().instance().set(&DataKey::NoirVerifier, &verifier);
        log!(&env, "Noir verifier set", verifier);
        Ok(())
    }

    pub fn get_noir_verifier(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::NoirVerifier)
    }

    /// Official KYC/RSBSA Verification of farmers
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"verify_farmer" || sha256(xdr((farmer, is_verified))) )`
    pub fn verify_farmer(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, farmer: Address, is_verified: bool) -> Result<(), Error> {
        require_multisig_auth(&env, b"verify_farmer", (farmer.clone(), is_verified).to_xdr(&env), signatures)?;

        env.storage().persistent().set(&DataKey::Verified(farmer.clone()), &is_verified);
        log!(&env, "Farmer verification status set", farmer, is_verified);
        env.events().publish((Symbol::new(&env, "farmer_verified"), farmer), is_verified);
        Ok(())
    }

    /// Set how long after purchase a policy stays ineligible for payouts
    /// (admin multisig). 0 disables the wait (tests); capped at 30 days.
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"set_waiting_period" || sha256(xdr((secs,))) )`
    pub fn set_waiting_period(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, secs: u64) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_waiting_period", (secs,).to_xdr(&env), signatures)?;
        if secs > MAX_WAITING_PERIOD_SECS {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().set(&DataKey::WaitingPeriodSecs, &secs);
        env.events().publish((Symbol::new(&env, "waiting_period_set"),), secs);
        Ok(())
    }

    /// Current waiting period in seconds (72 h when never set).
    pub fn get_waiting_period(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::WaitingPeriodSecs).unwrap_or(DEFAULT_WAITING_PERIOD_SECS)
    }

    /// Set the dispute window for future consensus (admin multisig), 60 s to 7 days.
    ///
    /// The signature is bound to `secs`, like `set_guardians`: signers sign
    /// `sha256( admin_nonce_be_8 || b"set_dispute_window" || sha256(xdr((secs,))) )`,
    /// so a signature for one window cannot be used to set a shorter one.
    pub fn set_dispute_window(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, secs: u64) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_dispute_window", (secs,).to_xdr(&env), signatures)?;

        store_dispute_window(&env, secs)?;
        env.events().publish((Symbol::new(&env, "dispute_window_set"),), secs);
        Ok(())
    }

    /// Set the consensus quorum threshold
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"set_quorum_threshold" || sha256(xdr((threshold,))) )`
    pub fn set_quorum_threshold(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, threshold: u32) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_quorum_threshold", (threshold,).to_xdr(&env), signatures)?;

        env.storage().instance().set(&DataKey::QuorumThreshold, &threshold);
        Ok(())
    }

    /// Set the DAO Address (Admin transition)
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"set_dao_address" || sha256(xdr((dao,))) )`
    pub fn set_dao_address(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, dao: Address) -> Result<(), Error> {
        require_multisig_auth(&env, b"set_dao_address", (dao.clone(),).to_xdr(&env), signatures)?;
        env.storage().instance().set(&DataKey::DaoAddress, &dao);
        Ok(())
    }

    /// Upgrade the contract WASM bytecode (Admin multisig authorized)
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"upgrade" || sha256(xdr((new_wasm_hash,))) )`
    pub fn upgrade(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
        require_multisig_auth(&env, b"upgrade", (new_wasm_hash.clone(),).to_xdr(&env), signatures)?;
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }

    /// DAO ONLY: Update premium rate multiplier for a geospatial risk zone
    pub fn update_premium_rate(env: Env, region: Symbol, multiplier: u32) -> Result<(), Error> {
        let dao: Address = env.storage().instance().get(&DataKey::DaoAddress).ok_or(Error::Unauthorized)?;
        dao.require_auth();
        if multiplier == 0 || multiplier > 1000 {
            return Err(Error::InvalidAmount);
        }
        env.storage().persistent().set(&DataKey::RiskZoneMultiplier(region.clone()), &multiplier);
        env.events().publish(
            (Symbol::new(&env, "dao_rate_updated"), region),
            multiplier,
        );
        Ok(())
    }

    /// DAO ONLY: Read the current premium rate multiplier for a risk zone.
    pub fn get_premium_rate(env: Env, region: Symbol) -> u32 {
        env.storage().persistent().get(&DataKey::RiskZoneMultiplier(region)).unwrap_or(100)
    }

    /// DAO ONLY: Update the oracle consensus quorum threshold.
    /// Called by tyfi_dao invocation bridge after a successful governance vote.
    pub fn dao_update_quorum_threshold(env: Env, new_threshold: u32) -> Result<(), Error> {
        let dao: Address = env.storage().instance().get(&DataKey::DaoAddress).ok_or(Error::Unauthorized)?;
        dao.require_auth();
        if new_threshold == 0 || new_threshold > 100 {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().set(&DataKey::QuorumThreshold, &new_threshold);
        env.events().publish(
            (Symbol::new(&env, "dao_quorum_updated"),),
            new_threshold,
        );
        log!(&env, "DAO updated oracle quorum threshold:", new_threshold);
        Ok(())
    }

    /// DAO ONLY: Update maximum coverage-to-TVL ratio (solvency cap in basis points).
    /// `new_cap_bps` range: 100–9500 (1%–95% of TVL). Prevents vault over-coverage.
    pub fn dao_update_solvency_cap(env: Env, new_cap_bps: u32) -> Result<(), Error> {
        let dao: Address = env.storage().instance().get(&DataKey::DaoAddress).ok_or(Error::Unauthorized)?;
        dao.require_auth();
        if new_cap_bps < 100 || new_cap_bps > 9500 {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().set(&DataKey::SolvencyCapBps, &new_cap_bps);
        env.events().publish(
            (Symbol::new(&env, "dao_solvency_cap_updated"),),
            new_cap_bps,
        );
        log!(&env, "DAO updated solvency cap (bps):", new_cap_bps);
        Ok(())
    }

    /// DAO ONLY: Update the dispute window for future consensus, 60 s to 7 days.
    pub fn dao_update_dispute_window(env: Env, secs: u64) -> Result<(), Error> {
        let dao: Address = env.storage().instance().get(&DataKey::DaoAddress).ok_or(Error::Unauthorized)?;
        dao.require_auth();
        store_dispute_window(&env, secs)?;
        env.events().publish((Symbol::new(&env, "dao_dispute_window_set"),), secs);
        Ok(())
    }

    /// DAO ONLY: Register or deactivate a weather oracle via DAO governance.
    /// Unlike set_oracle (admin multisig), this path is governed by token-weighted vote.
    pub fn dao_set_oracle(env: Env, oracle: Address, active: bool) -> Result<(), Error> {
        let dao: Address = env.storage().instance().get(&DataKey::DaoAddress).ok_or(Error::Unauthorized)?;
        dao.require_auth();
        env.storage().persistent().set(&DataKey::Oracle(oracle.clone()), &active);
        env.events().publish(
            (Symbol::new(&env, "dao_oracle_set"), oracle.clone()),
            active,
        );
        log!(&env, "DAO set oracle status:", oracle, active);
        Ok(())
    }

    /// Get current solvency cap in basis points (default 8000 = 80% of TVL).
    /// `subscribe` refuses a policy that would take active cover above it.
    pub fn get_solvency_cap(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::SolvencyCapBps).unwrap_or(8000)
    }

    // --- Public Premium Subsidy Pool ---

    /// Donors can deposit XLM into the public premium subsidy pool
    pub fn deposit_subsidy(env: Env, donor: Address, amount: i128) -> Result<(), Error> {
        donor.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let xlm_token_addr: Address = env.storage().instance().get(&DataKey::XlmToken).ok_or(Error::NotInitialized)?;
        let client = token::Client::new(&env, &xlm_token_addr);
        client.transfer(&donor, &env.current_contract_address(), &amount);

        let balance: i128 = env.storage().instance().get(&DataKey::SubsidyBalance).unwrap_or(0);
        let new_balance = balance.checked_add(amount).ok_or(Error::Overflow)?;
        env.storage().instance().set(&DataKey::SubsidyBalance, &new_balance);

        env.events().publish(
            (Symbol::new(&env, "deposit_subsidy"), donor),
            amount
        );

        Ok(())
    }

    /// Get total subsidy pool balance
    pub fn get_subsidy_balance(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::SubsidyBalance).unwrap_or(0)
    }

    // --- Reinsurance Yield-Seeking Pool (Liquidity Provision) ---

    /// Reinsurance pool deposits (Yield Seekers back the pool to gain interest from premiums)
    pub fn deposit_reinsurance(env: Env, lp: Address, amount: i128) -> Result<i128, Error> {
        lp.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let xlm_token_addr: Address = env.storage().instance().get(&DataKey::XlmToken).ok_or(Error::NotInitialized)?;
        let client = token::Client::new(&env, &xlm_token_addr);
        client.transfer(&lp, &env.current_contract_address(), &amount);

        let mut total_shares: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceShares).unwrap_or(0);
        let mut total_deposited: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceDeposited).unwrap_or(0);

        let shares = if total_shares == 0 || total_deposited == 0 {
            amount
        } else {
            (amount.checked_mul(total_shares).ok_or(Error::Overflow)?)
                .checked_div(total_deposited).ok_or(Error::Overflow)?
        };

        let mut lp_share_balance: i128 = env.storage().persistent().get(&DataKey::LpShares(lp.clone())).unwrap_or(0);
        lp_share_balance = lp_share_balance.checked_add(shares).ok_or(Error::Overflow)?;
        env.storage().persistent().set(&DataKey::LpShares(lp.clone()), &lp_share_balance);

        total_shares = total_shares.checked_add(shares).ok_or(Error::Overflow)?;
        total_deposited = total_deposited.checked_add(amount).ok_or(Error::Overflow)?;

        env.storage().instance().set(&DataKey::TotalReinsuranceShares, &total_shares);
        env.storage().instance().set(&DataKey::TotalReinsuranceDeposited, &total_deposited);

        env.events().publish(
            (Symbol::new(&env, "deposit_reinsurance"), lp),
            (amount, shares)
        );

        Ok(shares)
    }

    /// Reinsurance pool withdrawals (burning LP shares for XLM)
    pub fn withdraw_reinsurance(env: Env, lp: Address, shares: i128) -> Result<i128, Error> {
        lp.require_auth();
        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut lp_share_balance: i128 = env.storage().persistent().get(&DataKey::LpShares(lp.clone())).unwrap_or(0);
        if lp_share_balance < shares {
            return Err(Error::InvalidAmount);
        }

        let mut total_shares: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceShares).unwrap_or(0);
        let mut total_deposited: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceDeposited).unwrap_or(0);

        if total_shares == 0 {
            return Err(Error::InvalidAmount);
        }

        let amount = (shares.checked_mul(total_deposited).ok_or(Error::Overflow)?)
            .checked_div(total_shares).ok_or(Error::Overflow)?;

        // --- Security Fix A: LP withdrawal lock during active coverage ---
        // LPs may only exit "free" capital — the portion of the pool not
        // already committed to cover active policy payouts.  Withdrawing below
        // the outstanding coverage floor would leave valid claimants unable to
        // collect their insured payouts (rug-pull vector).
        let outstanding_coverage: i128 = env.storage().instance().get(&DataKey::TotalOutstandingCoverage).unwrap_or(0);
        let free_capital = total_deposited.saturating_sub(outstanding_coverage);
        if amount > free_capital {
            return Err(Error::InsufficientLiquidity);
        }

        let xlm_token_addr: Address = env.storage().instance().get(&DataKey::XlmToken).ok_or(Error::NotInitialized)?;
        let client = token::Client::new(&env, &xlm_token_addr);
        let contract_balance = client.balance(&env.current_contract_address());

        if contract_balance < amount {
            return Err(Error::InsufficientLiquidity);
        }

        lp_share_balance = lp_share_balance.checked_sub(shares).ok_or(Error::Overflow)?;
        env.storage().persistent().set(&DataKey::LpShares(lp.clone()), &lp_share_balance);

        total_shares = total_shares.checked_sub(shares).ok_or(Error::Overflow)?;
        total_deposited = total_deposited.checked_sub(amount).ok_or(Error::Overflow)?;

        env.storage().instance().set(&DataKey::TotalReinsuranceShares, &total_shares);
        env.storage().instance().set(&DataKey::TotalReinsuranceDeposited, &total_deposited);

        client.transfer(&env.current_contract_address(), &lp, &amount);

        env.events().publish(
            (Symbol::new(&env, "withdraw_reinsurance"), lp),
            (amount, shares)
        );

        Ok(amount)
    }

    /// Get details of LP shares
    pub fn get_lp_shares(env: Env, lp: Address) -> i128 {
        env.storage().persistent().get(&DataKey::LpShares(lp)).unwrap_or(0)
    }

    /// Transfer reinsurance bond shares to another address (Tokenized Bond Trading)
    pub fn transfer_shares(env: Env, from: Address, to: Address, amount: i128) -> Result<(), Error> {
        from.require_auth();
        // Both balances are read before either is written, so with one address
        // the credit would overwrite the debit and create shares.
        if from == to {
            return Err(Error::InvalidAmount);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut from_balance: i128 = env.storage().persistent().get(&DataKey::LpShares(from.clone())).unwrap_or(0);
        if from_balance < amount {
            return Err(Error::InvalidAmount);
        }

        let mut to_balance: i128 = env.storage().persistent().get(&DataKey::LpShares(to.clone())).unwrap_or(0);

        from_balance = from_balance.checked_sub(amount).ok_or(Error::Overflow)?;
        to_balance = to_balance.checked_add(amount).ok_or(Error::Overflow)?;

        env.storage().persistent().set(&DataKey::LpShares(from.clone()), &from_balance);
        env.storage().persistent().set(&DataKey::LpShares(to.clone()), &to_balance);

        env.events().publish(
            (Symbol::new(&env, "transfer_shares"), from, to),
            amount
        );

        Ok(())
    }

    /// Get total reinsurance deposited
    pub fn get_total_reinsurance_deposited(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::TotalReinsuranceDeposited).unwrap_or(0)
    }

    /// Get total reinsurance shares
    pub fn get_total_reinsurance_shares(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::TotalReinsuranceShares).unwrap_or(0)
    }

    /// Get the total outstanding coverage liability (sum of all active policy payout_amounts).
    /// Free capital available for LP withdrawal = TotalReinsuranceDeposited - TotalOutstandingCoverage.
    pub fn get_total_outstanding_coverage(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::TotalOutstandingCoverage).unwrap_or(0)
    }

    // --- MicroLoans ---

    /// Originate an uncollateralized rebuilding micro-loan.
    ///
    /// # Loan caps (Finding 2 fix)
    ///
    /// A verified farmer's total outstanding (unrepaid) principal across all active
    /// loans is capped at `MAX_FARMER_LOAN_BPS / 10_000` of the current pool
    /// (`TotalReinsuranceDeposited`). With `MAX_FARMER_LOAN_BPS = 2_000` this is 20%.
    /// The cap is re-evaluated at origination time against the live pool balance,
    /// so as the pool grows or shrinks the cap moves with it.
    ///
    /// Repaying a loan decreases `FarmerOutstandingPrincipal`, restoring headroom.
    pub fn originate_microloan(env: Env, farmer: Address, loan_id: Symbol, amount: i128, yield_prediction: u32) -> Result<(), Error> {
        farmer.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let is_verified: bool = env.storage().persistent().get(&DataKey::Verified(farmer.clone())).unwrap_or(false);
        if !is_verified {
            return Err(Error::NotVerified);
        }

        // Reject a duplicate loan_id for this farmer (loan must not already be active).
        if let Some(existing) = env.storage().persistent().get::<_, MicroLoan>(&DataKey::MicroLoan(farmer.clone(), loan_id.clone())) {
            if existing.is_active {
                return Err(Error::AlreadyInitialized);
            }
        }

        let xlm_token_addr: Address = env.storage().instance().get(&DataKey::XlmToken).ok_or(Error::NotInitialized)?;
        let client = token::Client::new(&env, &xlm_token_addr);

        let contract_balance = client.balance(&env.current_contract_address());
        if contract_balance < amount {
            return Err(Error::InsufficientLiquidity);
        }

        let mut total_deposited: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceDeposited).unwrap_or(0);
        if total_deposited < amount {
            return Err(Error::InsufficientLiquidity);
        }

        // --- Per-farmer outstanding principal cap ---
        // cap = total_deposited * MAX_FARMER_LOAN_BPS / 10_000
        let pool_cap: i128 = (total_deposited * MAX_FARMER_LOAN_BPS) / 10_000;
        let outstanding: i128 = env.storage().persistent()
            .get(&DataKey::FarmerOutstandingPrincipal(farmer.clone()))
            .unwrap_or(0i128);
        let new_outstanding = outstanding.checked_add(amount).ok_or(Error::Overflow)?;
        if new_outstanding > pool_cap {
            return Err(Error::LoanCapExceeded);
        }

        // Update accounting before transfer (checks-effects-interactions).
        total_deposited = total_deposited.checked_sub(amount).ok_or(Error::Overflow)?;
        env.storage().instance().set(&DataKey::TotalReinsuranceDeposited, &total_deposited);

        env.storage().persistent().set(
            &DataKey::FarmerOutstandingPrincipal(farmer.clone()),
            &new_outstanding,
        );

        let loan = MicroLoan {
            farmer: farmer.clone(),
            amount,
            yield_prediction,
            repaid: 0,
            is_active: true,
        };

        env.storage().persistent().set(&DataKey::MicroLoan(farmer.clone(), loan_id.clone()), &loan);

        client.transfer(&env.current_contract_address(), &farmer, &amount);

        env.events().publish(
            (Symbol::new(&env, "originate_microloan"), farmer, loan_id),
            (amount, yield_prediction)
        );

        Ok(())
    }

    /// Repay a microloan, restoring the repaid amount to pool reserves.
    pub fn repay_microloan(env: Env, farmer: Address, loan_id: Symbol, amount: i128) -> Result<(), Error> {
        farmer.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut loan: MicroLoan = env.storage().persistent().get(&DataKey::MicroLoan(farmer.clone(), loan_id.clone())).ok_or(Error::NotInitialized)?;
        if !loan.is_active {
            return Err(Error::NotInitialized);
        }

        let xlm_token_addr: Address = env.storage().instance().get(&DataKey::XlmToken).ok_or(Error::NotInitialized)?;
        let client = token::Client::new(&env, &xlm_token_addr);

        client.transfer(&farmer, &env.current_contract_address(), &amount);

        loan.repaid = loan.repaid.checked_add(amount).ok_or(Error::Overflow)?;
        let fully_repaid = loan.repaid >= loan.amount;
        if fully_repaid {
            loan.is_active = false;
        }

        env.storage().persistent().set(&DataKey::MicroLoan(farmer.clone(), loan_id.clone()), &loan);

        // Restore repaid principal to pool accounting.
        let mut total_deposited: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceDeposited).unwrap_or(0);
        total_deposited = total_deposited.checked_add(amount).ok_or(Error::Overflow)?;
        env.storage().instance().set(&DataKey::TotalReinsuranceDeposited, &total_deposited);

        // Decrease the farmer's outstanding principal tracker.
        let outstanding: i128 = env.storage().persistent()
            .get(&DataKey::FarmerOutstandingPrincipal(farmer.clone()))
            .unwrap_or(0i128);
        // Clamp to zero to guard against any accounting edge cases.
        let new_outstanding = outstanding.saturating_sub(amount);
        env.storage().persistent().set(
            &DataKey::FarmerOutstandingPrincipal(farmer.clone()),
            &new_outstanding,
        );

        env.events().publish(
            (Symbol::new(&env, "repay_microloan"), farmer, loan_id),
            amount
        );

        Ok(())
    }

    // --- Farmer Subscription and Core Operations ---

    /// Subscribe a farm to a parametric insurance policy for a specific season
    pub fn subscribe(env: Env, farmer: Address, farm_id: Symbol, region: Symbol, season: Symbol, premium: i128) -> Result<(), Error> {
        farmer.require_auth();
        if premium <= 0 {
            return Err(Error::InvalidAmount);
        }

        let is_verified: bool = env.storage().persistent().get(&DataKey::Verified(farmer.clone())).unwrap_or(false);
        if !is_verified {
            return Err(Error::NotVerified);
        }

        // --- Approaching-storm lock-out ---
        // Checked before any token transfer or storage write, so a rejected
        // subscription moves no funds and does not consume the (farm_id,
        // season) key. Expired alerts are ignored by get_storm_alert.
        if Self::get_storm_alert(env.clone(), region.clone()).is_some() {
            return Err(Error::RegionLockedOut);
        }

        // --- Security Fix B: Policy re-subscription guard ---
        // A (farm_id, season) key is permanently consumed after first use.
        // Even a deactivated (paid-out) policy cannot be re-subscribed — the
        // season is a unique, non-reusable claims window.
        if env.storage().persistent().has(&DataKey::Policy(farmer.clone(), farm_id.clone(), season.clone())) {
            return Err(Error::PolicyAlreadyUsed);
        }

        let is_mainnet = env.storage().instance().get(&DataKey::IsMainnetMode).unwrap_or(false);
        let xlm_token_addr: Address = env.storage().instance().get(&DataKey::XlmToken).ok_or(Error::NotInitialized)?;
        let client = token::Client::new(&env, &xlm_token_addr);

        // The farmer's share of the base premium, and what the subsidy pool adds.
        let (farmer_to_pay, subsidy_used) = if is_mainnet {
            // Mainnet handles direct payment with no premium subsidy for isolated risk integrity
            (premium, 0)
        } else {
            // Apply testnet 50% premium subsidy
            let mut subsidy_balance: i128 = env.storage().instance().get(&DataKey::SubsidyBalance).unwrap_or(0);
            let subsidy_portion = premium.checked_div(2).ok_or(Error::Overflow)?;

            if subsidy_balance >= subsidy_portion {
                subsidy_balance = subsidy_balance.checked_sub(subsidy_portion).ok_or(Error::Overflow)?;
                env.storage().instance().set(&DataKey::SubsidyBalance, &subsidy_balance);
                (premium.checked_sub(subsidy_portion).ok_or(Error::Overflow)?, subsidy_portion)
            } else {
                (premium, 0)
            }
        };

        // Apply Risk Zone Multiplier if exists
        let mut risk_multiplier: u32 = env.storage().persistent().get(&DataKey::RiskZoneMultiplier(region.clone())).unwrap_or(100);
        if risk_multiplier == 0 {
            risk_multiplier = 100;
        }
        let adjusted_premium = (premium * risk_multiplier as i128) / 100;
        let adjusted_farmer_to_pay = (farmer_to_pay * risk_multiplier as i128) / 100;

        // --- Security Fix C (part 1): Solvency cap check ---
        // Compute the payout obligation before accepting the premium.  All active
        // cover, including this policy, may use at most `get_solvency_cap` of
        // the pool as it stands before the sale (the new premium does not make
        // room for its own cover).  Above that we reject with
        // CoverageCapExceeded so farmers see honest capacity limits rather
        // than buying coverage that can never be honoured.  Policies already
        // sold are not touched when the cap or the pool changes.
        let payout_amount = adjusted_premium.checked_mul(10).ok_or(Error::Overflow)?;
        let total_deposited: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceDeposited).unwrap_or(0);
        let outstanding_coverage: i128 = env.storage().instance().get(&DataKey::TotalOutstandingCoverage).unwrap_or(0);
        let new_outstanding = outstanding_coverage.checked_add(payout_amount).ok_or(Error::Overflow)?;
        let cap_bps = Self::get_solvency_cap(env.clone()) as i128;
        let used = new_outstanding.checked_mul(10_000).ok_or(Error::Overflow)?;
        if used > total_deposited.checked_mul(cap_bps).ok_or(Error::Overflow)? {
            return Err(Error::CoverageCapExceeded);
        }

        client.transfer(&farmer, &env.current_contract_address(), &adjusted_farmer_to_pay);

        let policy = Policy {
            farm_id: farm_id.clone(),
            region: region.clone(),
            season: season.clone(),
            premium,
            payout_amount,
            is_active: true,
        };

        env.storage().persistent().set(&DataKey::Policy(farmer.clone(), farm_id.clone(), season.clone()), &policy);
        // Extend TTL to ~1 year (≈6,307,200 ledgers at 5s each) so policies don't expire
        env.storage().persistent().extend_ttl(
            &DataKey::Policy(farmer.clone(), farm_id.clone(), season.clone()),
            100,
            6_307_200
        );

        // Payouts only count for consensus reached at or after this time. Stored
        // separately from Policy so existing policies keep decoding.
        let waiting = Self::get_waiting_period(env.clone());
        let active_from = env.ledger().timestamp().saturating_add(waiting);
        let active_key = DataKey::PolicyActiveFrom(farmer.clone(), farm_id.clone(), season.clone());
        env.storage().persistent().set(&active_key, &active_from);
        env.storage().persistent().extend_ttl(&active_key, 100, 6_307_200);

        // Add farm to farmer's list
        let mut farms: Vec<Symbol> = env.storage().persistent().get(&DataKey::FarmList(farmer.clone())).unwrap_or(Vec::new(&env));
        let mut exists = false;
        for i in 0..farms.len() {
            if farms.get(i).unwrap() == farm_id {
                exists = true;
                break;
            }
        }
        if !exists {
            farms.push_back(farm_id.clone());
            env.storage().persistent().set(&DataKey::FarmList(farmer.clone()), &farms);
        }

        // Premiums serve as pool reserves. Record what the pool really received:
        // the tokens the farmer paid, at the region's rate, plus the tokens moved
        // from the subsidy pool. The base `premium` equals that only at rate 100.
        let received = adjusted_farmer_to_pay.checked_add(subsidy_used).ok_or(Error::Overflow)?;
        let mut total_deposited_mut: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceDeposited).unwrap_or(0);
        total_deposited_mut = total_deposited_mut.checked_add(received).ok_or(Error::Overflow)?;
        env.storage().instance().set(&DataKey::TotalReinsuranceDeposited, &total_deposited_mut);

        // --- Security Fix C (part 2): Track outstanding coverage liability ---
        env.storage().instance().set(&DataKey::TotalOutstandingCoverage, &new_outstanding);

        env.events().publish(
            (Symbol::new(&env, "subscribe"), farmer),
            (farm_id, region, season, premium, farmer_to_pay)
        );

        Ok(())
    }
    // --- Weather Reporting and Multi-Oracle Consensus ---

    /// Oracles submit damage estimation reports (Combined Oracle + AI) for a typhoon in a region, along with raw wind speed
    pub fn submit_weather_report(env: Env, oracle: Address, typhoon_id: Symbol, region: Symbol, damage_percentage: u32, wind_speed: u32) -> Result<(), Error> {
        oracle.require_auth();
        Self::process_weather_report(&env, &oracle, &typhoon_id, &region, damage_percentage, wind_speed)
    }

    /// Submit a weather report backed by a Groth16 proof (weather_threshold circuit).
    ///
    /// The proof shows the oracle's registered EdDSA key signed a wind reading
    /// for this typhoon and region that is at least `wind_floor`, without
    /// revealing the reading. The contract builds every public input itself,
    /// so a proof only verifies for the exact (oracle key, typhoon, region,
    /// wind_floor, damage) it was generated for. `wind_floor` is stored as the
    /// attested wind speed, a lower bound that the payout bands compare against.
    pub fn submit_weather_report_zk(
        env: Env,
        oracle: Address,
        typhoon_id: Symbol,
        region: Symbol,
        damage_percentage: u32,
        wind_floor: u32,
        proof: Groth16Proof,
    ) -> Result<(), Error> {
        oracle.require_auth();

        let vk: Groth16VerifyingKey = env.storage().instance().get(&DataKey::ZkVerifyingKey).ok_or(Error::ZkNotConfigured)?;
        let key_hash: U256 = env.storage().persistent().get(&DataKey::OracleZkKeyHash(oracle.clone())).ok_or(Error::ZkNotConfigured)?;

        let mut public_inputs: Vec<U256> = Vec::new(&env);
        public_inputs.push_back(key_hash);
        public_inputs.push_back(symbol_to_field(&env, &typhoon_id));
        public_inputs.push_back(symbol_to_field(&env, &region));
        public_inputs.push_back(U256::from_u32(&env, wind_floor));
        public_inputs.push_back(U256::from_u32(&env, damage_percentage));

        if !verifier::verify_groth16(&env, &vk, &proof, &public_inputs) {
            return Err(Error::InvalidProof);
        }
        env.events().publish(
            (Symbol::new(&env, "zk_report_verified"), typhoon_id.clone(), region.clone()),
            (oracle.clone(), wind_floor, damage_percentage),
        );
        Self::process_weather_report(&env, &oracle, &typhoon_id, &region, damage_percentage, wind_floor)
    }

    /// Submit a weather report backed by an UltraHonk proof of the Noir
    /// weather circuit (`circuits/weather_threshold_noir`), the same statement
    /// as `submit_weather_report_zk`. The vault builds the five public inputs
    /// itself (32-byte big-endian, circuit order) and the verifier contract set
    /// by `set_noir_verifier` checks the proof against its fixed key.
    pub fn submit_weather_report_noir(
        env: Env,
        oracle: Address,
        typhoon_id: Symbol,
        region: Symbol,
        damage_percentage: u32,
        wind_floor: u32,
        proof: Bytes,
    ) -> Result<(), Error> {
        oracle.require_auth();

        let verifier: Address = env.storage().instance().get(&DataKey::NoirVerifier).ok_or(Error::ZkNotConfigured)?;
        let key_hash: U256 = env.storage().persistent().get(&DataKey::OracleZkKeyHash(oracle.clone())).ok_or(Error::ZkNotConfigured)?;

        let mut public_inputs = Bytes::new(&env);
        for input in [
            key_hash,
            symbol_to_field(&env, &typhoon_id),
            symbol_to_field(&env, &region),
            U256::from_u32(&env, wind_floor),
            U256::from_u32(&env, damage_percentage),
        ] {
            public_inputs.append(&input.to_be_bytes());
        }

        let mut args: Vec<soroban_sdk::Val> = Vec::new(&env);
        args.push_back(public_inputs.into_val(&env));
        args.push_back(proof.into_val(&env));
        let verified = env.try_invoke_contract::<(), soroban_sdk::Error>(&verifier, &Symbol::new(&env, "verify_proof"), args);
        if !matches!(verified, Ok(Ok(()))) {
            return Err(Error::InvalidProof);
        }
        env.events().publish(
            (Symbol::new(&env, "noir_report_verified"), typhoon_id.clone(), region.clone()),
            (oracle.clone(), wind_floor, damage_percentage),
        );
        Self::process_weather_report(&env, &oracle, &typhoon_id, &region, damage_percentage, wind_floor)
    }

    fn process_weather_report(
        env: &Env,
        oracle: &Address,
        typhoon_id: &Symbol,
        region: &Symbol,
        damage_percentage: u32,
        wind_speed: u32,
    ) -> Result<(), Error> {
        if damage_percentage > 100 {
            return Err(Error::InvalidAmount);
        }

        // Before anything is cleared: only an active oracle may reopen a
        // cancelled consensus.
        require_active_oracle(env, oracle)?;
        clear_cancelled_consensus(env, typhoon_id, region);

        let already_reached = env.storage().persistent().get(&DataKey::ConsensusReached(typhoon_id.clone(), region.clone())).unwrap_or(false);
        if already_reached {
            return Err(Error::AlreadyInitialized);
        }

        let is_mainnet = env.storage().instance().get(&DataKey::IsMainnetMode).unwrap_or(false);

        if is_mainnet {
            // Single authorized oracle immediately establishes absolute consensus
            env.storage().persistent().set(&DataKey::ConsensusDamagePercentage(typhoon_id.clone(), region.clone()), &damage_percentage);
            env.storage().persistent().set(&DataKey::ConsensusReached(typhoon_id.clone(), region.clone()), &true);
            env.storage().persistent().set(&DataKey::ConsensusAt(typhoon_id.clone(), region.clone()), &env.ledger().timestamp());
            bump_persistent(env, &DataKey::ConsensusAt(typhoon_id.clone(), region.clone()));
            env.storage().persistent().set(&DataKey::OracleWindSpeed(typhoon_id.clone(), region.clone()), &wind_speed);
            bump_persistent(env, &DataKey::OracleWindSpeed(typhoon_id.clone(), region.clone()));
            create_hold(env, typhoon_id, region)?;

            env.events().publish(
                (Symbol::new(env, "consensus_reached"), typhoon_id.clone(), region.clone()),
                damage_percentage
            );
        } else {
            // Testnet Sandbox: Multi-oracle quorum consensus
            env.storage().persistent().set(&DataKey::Report(typhoon_id.clone(), region.clone(), oracle.clone()), &damage_percentage);

            let mut reported: Vec<Address> = env.storage().persistent().get(&DataKey::ReportedOracles(typhoon_id.clone(), region.clone())).unwrap_or(Vec::new(env));

            let mut already_reported = false;
            for i in 0..reported.len() {
                if reported.get(i).unwrap() == *oracle {
                    already_reported = true;
                    break;
                }
            }

            if !already_reported {
                reported.push_back(oracle.clone());
                env.storage().persistent().set(&DataKey::ReportedOracles(typhoon_id.clone(), region.clone()), &reported);
            }

            let quorum: u32 = env.storage().instance().get(&DataKey::QuorumThreshold).unwrap_or(1);
            if reported.len() >= quorum {
                let mut sum: u64 = 0;
                let mut count: u64 = 0;
                for i in 0..reported.len() {
                    let o_addr = reported.get(i).unwrap();
                    let damage: u32 = env.storage().persistent().get(&DataKey::Report(typhoon_id.clone(), region.clone(), o_addr)).unwrap_or(0);
                    sum = sum.checked_add(damage as u64).ok_or(Error::Overflow)?;
                    count = count.checked_add(1).ok_or(Error::Overflow)?;
                }
                if count == 0 {
                    return Err(Error::NoConsensus);
                }
                let avg_damage = (sum.checked_div(count).ok_or(Error::Overflow)?) as u32;

                env.storage().persistent().set(&DataKey::ConsensusDamagePercentage(typhoon_id.clone(), region.clone()), &avg_damage);
                env.storage().persistent().set(&DataKey::ConsensusReached(typhoon_id.clone(), region.clone()), &true);
                env.storage().persistent().set(&DataKey::ConsensusAt(typhoon_id.clone(), region.clone()), &env.ledger().timestamp());
                bump_persistent(env, &DataKey::ConsensusAt(typhoon_id.clone(), region.clone()));
                env.storage().persistent().set(&DataKey::OracleWindSpeed(typhoon_id.clone(), region.clone()), &wind_speed);
                bump_persistent(env, &DataKey::OracleWindSpeed(typhoon_id.clone(), region.clone()));
                create_hold(env, typhoon_id, region)?;

                env.events().publish(
                    (Symbol::new(env, "consensus_reached"), typhoon_id.clone(), region.clone()),
                    avg_damage
                );
            }
        }

        Ok(())
    }

    /// Claim payout based on dynamic network-configured parametric curves for a specific farm and season
    pub fn claim_payout(env: Env, farmer: Address, farm_id: Symbol, season: Symbol, typhoon_id: Symbol) -> Result<i128, Error> {
        farmer.require_auth();

        let mut policy: Policy = env.storage().persistent().get(&DataKey::Policy(farmer.clone(), farm_id.clone(), season.clone())).ok_or(Error::PolicyNotActive)?;
        if !policy.is_active {
            return Err(Error::PolicyNotActive);
        }

        // Consensus reached, not cancelled, and past its dispute window.
        claim_gate(&env, &typhoon_id, &policy.region)?;

        // Waiting period: cover bought after the storm formed must not pay out.
        // subscribe always writes PolicyActiveFrom and every consensus writes
        // ConsensusAt, so a missing one means it predates this feature:
        // - policy without a start time: a Month 1 policy, claims as before;
        // - dated policy, undated consensus: the storm is older than the policy.
        let active_from: Option<u64> = env.storage().persistent().get(&DataKey::PolicyActiveFrom(farmer.clone(), farm_id.clone(), season.clone()));
        let consensus_at: Option<u64> = env.storage().persistent().get(&DataKey::ConsensusAt(typhoon_id.clone(), policy.region.clone()));
        if let Some(active_from) = active_from {
            if consensus_at.map_or(true, |at| at < active_from) {
                return Err(Error::PolicyInWaitingPeriod);
            }
        }

        let damage_percentage: u32 = env.storage().persistent().get(&DataKey::ConsensusDamagePercentage(typhoon_id.clone(), policy.region.clone())).unwrap_or(0);

        let mut payout_percentage = damage_percentage.min(100); // Fallback to clamped damage percentage if no bands

        // Advanced: Use Parametric Bands if available for this region
        if let Some(bands) = env.storage().persistent().get::<_, Vec<PayoutBand>>(&DataKey::ParametricBands(policy.region.clone())) {
            let wind_speed: u32 = env.storage().persistent().get(&DataKey::OracleWindSpeed(typhoon_id.clone(), policy.region.clone())).unwrap_or(0);

            payout_percentage = 0;
            for band in bands.iter() {
                if wind_speed >= band.min_wind_speed && band.payout_percentage > payout_percentage {
                    payout_percentage = band.payout_percentage.min(100);
                }
            }
        }

        if payout_percentage == 0 {
            return Err(Error::ThresholdNotMet);
        }

        let payout_amount = (policy.payout_amount.checked_mul(payout_percentage as i128).ok_or(Error::Overflow)?)
            .checked_div(100).ok_or(Error::Overflow)?;

        let xlm_token_addr: Address = env.storage().instance().get(&DataKey::XlmToken).ok_or(Error::NotInitialized)?;
        let client = token::Client::new(&env, &xlm_token_addr);
        let contract_balance = client.balance(&env.current_contract_address());

        if contract_balance < payout_amount {
            return Err(Error::InsufficientLiquidity);
        }

        policy.is_active = false;
        env.storage().persistent().set(&DataKey::Policy(farmer.clone(), farm_id.clone(), season.clone()), &policy);

        let mut total_deposited: i128 = env.storage().instance().get(&DataKey::TotalReinsuranceDeposited).unwrap_or(0);
        total_deposited = total_deposited.checked_sub(payout_amount).ok_or(Error::Overflow)?;
        if total_deposited < 0 {
            total_deposited = 0;
        }
        env.storage().instance().set(&DataKey::TotalReinsuranceDeposited, &total_deposited);

        // --- Security Fix C (part 3): Release outstanding coverage liability ---
        // Once a policy is settled (paid or thresholds not met) its reserved
        // payout obligation is removed from the solvency tracker.  We release
        // the full policy.payout_amount, not just the actual transfer, so the
        // tracker matches what was committed at subscribe time.
        let outstanding_coverage: i128 = env.storage().instance().get(&DataKey::TotalOutstandingCoverage).unwrap_or(0);
        let new_outstanding = outstanding_coverage.saturating_sub(policy.payout_amount);
        env.storage().instance().set(&DataKey::TotalOutstandingCoverage, &new_outstanding);

        client.transfer(&env.current_contract_address(), &farmer, &payout_amount);

        env.events().publish(
            (Symbol::new(&env, "payout_claimed"), farmer, farm_id),
            (typhoon_id, damage_percentage, payout_amount)
        );

        Ok(payout_amount)
    }

    // --- Getters ---

    /// The dispute window of a consensus. None before consensus, and for
    /// consensus reached before holds existed.
    pub fn get_consensus_hold(env: Env, typhoon_id: Symbol, region: Symbol) -> Option<ConsensusHold> {
        env.storage().persistent().get(&DataKey::ConsensusHold(typhoon_id, region))
    }

    /// Whether this storm's consensus is open for claims in this region. It
    /// does not check the farmer's own policy or waiting period, so it stays
    /// true for old storms that newer policies cannot claim. To check one
    /// policy, simulate `claim_payout`.
    pub fn is_claimable(env: Env, typhoon_id: Symbol, region: Symbol) -> bool {
        claim_gate(&env, &typhoon_id, &region).is_ok()
    }

    /// Dispute window applied to new consensus, in seconds (24 h when never set).
    pub fn get_dispute_window(env: Env) -> u64 {
        dispute_window(&env)
    }

    /// When a policy becomes payout-eligible (unix seconds). None for policies
    /// bought before the waiting period existed.
    pub fn get_policy_active_from(env: Env, farmer: Address, farm_id: Symbol, season: Symbol) -> Option<u64> {
        env.storage().persistent().get(&DataKey::PolicyActiveFrom(farmer, farm_id, season))
    }

    /// Get all farms registered for a farmer
    pub fn get_farmer_farms(env: Env, farmer: Address) -> Vec<Symbol> {
        env.storage().persistent().get(&DataKey::FarmList(farmer)).unwrap_or(Vec::new(&env))
    }

    /// Get details of a policy for a specific farm and season
    pub fn get_farm_policy(env: Env, farmer: Address, farm_id: Symbol, season: Symbol) -> Option<Policy> {
        env.storage().persistent().get(&DataKey::Policy(farmer, farm_id, season))
    }

    /// Get weather report submitted by specific oracle
    pub fn get_weather_report(env: Env, typhoon_id: Symbol, region: Symbol, oracle: Address) -> u32 {
        env.storage().persistent().get(&DataKey::Report(typhoon_id, region, oracle)).unwrap_or(0)
    }

    /// Get consensus damage percentage if consensus is reached
    pub fn get_consensus_damage_percentage(env: Env, typhoon_id: Symbol, region: Symbol) -> Option<u32> {
        let reached = env.storage().persistent().get(&DataKey::ConsensusReached(typhoon_id.clone(), region.clone())).unwrap_or(false);
        if reached {
            Some(env.storage().persistent().get(&DataKey::ConsensusDamagePercentage(typhoon_id, region)).unwrap_or(0))
        } else {
            None
        }
    }

    /// Get whether farmer is RSBSA verified
    pub fn is_farmer_verified(env: Env, farmer: Address) -> bool {
        env.storage().persistent().get(&DataKey::Verified(farmer)).unwrap_or(false)
    }

    /// Get the outstanding unrepaid principal for a farmer across all active loans
    pub fn get_farmer_outstanding_principal(env: Env, farmer: Address) -> i128 {
        env.storage().persistent()
            .get(&DataKey::FarmerOutstandingPrincipal(farmer))
            .unwrap_or(0i128)
    }

    /// Admin Multi-sig: Update parametric payout bands for a region
    ///
    /// Signers must produce ed25519 signatures over:
    ///   `sha256( nonce_be_8_bytes || b"update_parametric_bands" || sha256(xdr((region, bands))) )`
    pub fn update_parametric_bands(env: Env, signatures: Vec<(BytesN<32>, BytesN<64>)>, region: Symbol, bands: Vec<PayoutBand>) -> Result<(), Error> {
        require_multisig_auth(&env, b"update_parametric_bands", (region.clone(), bands.clone()).to_xdr(&env), signatures)?;
        for band in bands.iter() {
            if band.payout_percentage > 100 {
                return Err(Error::InvalidAmount);
            }
        }
        env.storage().persistent().set(&DataKey::ParametricBands(region.clone()), &bands);
        bump_persistent(&env, &DataKey::ParametricBands(region.clone()));
        Ok(())
    }
}

#[cfg(test)]
mod test;

#[cfg(test)]
mod test_auth;

#[cfg(test)]
mod test_reinsurance;

#[cfg(test)]
mod test_security;
#[cfg(test)]
mod zk_fixture;

#[cfg(test)]
mod test_zk;

#[cfg(test)]
mod test_noir;

#[cfg(test)]
mod test_guardian;

#[cfg(test)]
mod test_lockout;

#[cfg(test)]
mod test_circuit_breaker;

#[cfg(test)]
mod test_vectors;

#[cfg(test)]
mod test_premiums;
