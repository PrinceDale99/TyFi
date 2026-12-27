// Month 2 helpers: guardian multisig signatures and vault calls, built on the
// week 4 CLI helpers (which sign admin calls: `adminSigs`). Secrets stay in the
// Stellar CLI keystore; nothing here reads or writes a key file.
import { Keypair } from '@stellar/stellar-sdk';
import { spawnSync } from 'node:child_process';
import { ID, NET, VAULT, addressOf, adminSigs, latestTx, multisigDigest, secretOf, sv, tupleXdr, view } from '../week4/lib.mjs';

export * from '../week4/lib.mjs';

/** stellar CLI identities for the three team test guardians (threshold 2). */
export const GUARDIAN_IDS = ['w1_guardian_1', 'w1_guardian_2', 'w1_guardian_3'];
/** Throwaway demo farmers: existing funded testnet identities. */
export const FARMER_IDS = ['user_1', 'user_2', 'user_3'];

const unquote = (s) => s.replace(/"/g, '');
const signPair = (kp, digest) => [kp.rawPublicKey().toString('hex'), kp.sign(digest).toString('hex')];
const pair = (identity, digest) => signPair(Keypair.fromSecret(secretOf(identity)), digest);

export const rawPublicKey = (identity) => Keypair.fromSecret(secretOf(identity)).rawPublicKey().toString('hex');

/** Admin signatures for `set_guardians(keys, threshold)`. */
export const adminSignaturesSetGuardians = (keysHex, threshold) => adminSigs('set_guardians', sv.vec(keysHex.map(sv.bytes)), sv.u32(threshold));

/** Arguments bound by `guardian_cancel_hold`. */
export const cancelHoldArgs = (typhoonId, region) => tupleXdr(sv.symbol(typhoonId), sv.symbol(region));

/** Guardian multisig: sha256(guardian_nonce_be || fn_name || args_xdr), one pair per signer. */
export function guardianSignatures(identities, fnName, argsXdr) {
  const nonce = BigInt(unquote(view(VAULT, 'get_guardian_nonce')));
  const digest = multisigDigest(nonce, fnName, argsXdr);
  return JSON.stringify(identities.map((id) => pair(id, digest)));
}

/**
 * The `deployer` account's master key was rotated out after a leak (weight 0);
 * its signer is now the `deployer-v2` key. Transactions whose source is
 * `deployer` therefore use --source-account <G...> --sign-with-key deployer-v2.
 * Any other source is passed through as a normal CLI identity.
 */
export const DEPLOYER_SIGNER = process.env.DEPLOYER_SIGNER || 'deployer-v2';
export const sourceArgs = (identity) =>
  identity === ID.deployer ? ['--source-account', addressOf(identity), '--sign-with-key', DEPLOYER_SIGNER] : ['--source', identity];

/** Sends a vault invocation from `identity` and returns { hash, result }. */
export function invokeVault(identity, fn, args = []) {
  const res = spawnSync('stellar', ['contract', 'invoke', '--id', VAULT, ...sourceArgs(identity), ...NET, '--send=yes', '--', fn, ...args], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`${fn} failed:\n${res.stderr}`);
  return { hash: latestTx(addressOf(identity)), result: res.stdout.trim() };
}

/**
 * What the vault answers if `identity` claims a storm for its own farm.
 * Simulation only (--send=no), so a refusal has an error code but no hash.
 */
export function simulateClaim(identity, farmId, season, typhoonId) {
  const res = spawnSync('stellar', ['contract', 'invoke', '--id', VAULT, '--source', identity, ...NET, '--send=no', '--', 'claim_payout',
    '--farmer', addressOf(identity), '--farm_id', farmId, '--season', season, '--typhoon_id', typhoonId], { encoding: 'utf8' });
  const claim = { identity, farmId, typhoonId };
  if (res.status === 0) return { ...claim, contractError: null, wouldPayStroops: unquote(res.stdout.trim()) };
  const code = res.stderr.match(/Error\(Contract, #(\d+)\)/)?.[1];
  if (!code) throw new Error(`Could not simulate ${farmId} / ${typhoonId}: ${res.stderr.trim().split('\n')[0]}`);
  return { ...claim, contractError: Number(code), wouldPayStroops: null };
}

/** Uploads a wasm from `identity`; returns the tx hash. */
export function uploadWasm(identity, wasmPath) {
  const res = spawnSync('stellar', ['contract', 'upload', '--wasm', wasmPath, ...sourceArgs(identity), ...NET], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`upload failed:\n${res.stderr}`);
  return latestTx(addressOf(identity));
}
