/**
 * The co-op console's checks around the vault's `verify_farmer`.
 *
 * The admin key never comes here. An officer signs on the co-op's own computer
 * (scripts/month2/sign_verify_farmer.mjs) and pastes the result, which holds
 * only public keys and signatures. Everything is checked against the live
 * vault before any wallet is asked to pay the fee.
 */
import { Buffer } from 'buffer';
import { Address, Keypair, StrKey, hash, xdr } from '@stellar/stellar-sdk';
import { VAULT_ID, readVaultWith, shortAddress } from './transparency';

export interface Approval {
  vault: string;
  farmer: string;
  nonce: string;
  signatures: [publicKey: string, signature: string][];
}
export interface AdminState { nonce: bigint; keys: string[]; threshold: number }

const isHex = (v: unknown, bytes: number): v is string => typeof v === 'string' && new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(v);
export const isWalletAddress = (a: unknown): a is string => typeof a === 'string' && (StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a));

/** The approval in `text`. Throws a message for the officer. */
export function parseApproval(text: string): Approval {
  let a: Record<string, unknown>;
  try {
    a = JSON.parse(text);
  } catch {
    throw new Error('This is not an approval. Copy everything the signing script printed between the two lines.');
  }
  if (!a || a.action !== 'verify_farmer' || a.isVerified !== true) throw new Error('This is not an approval to verify a farmer.');
  if (a.network !== 'testnet' || a.vault !== VAULT_ID) throw new Error('This approval is for a different vault.');
  if (!isWalletAddress(a.farmer)) throw new Error('The farmer’s address in this approval is not valid. Sign it again.');
  if (typeof a.nonce !== 'string' || !/^\d{1,20}$/.test(a.nonce)) throw new Error('This approval has no valid number. Sign it again.');
  const pairs = a.signatures;
  if (!Array.isArray(pairs) || !pairs.length || !pairs.every((p) => Array.isArray(p) && p.length === 2 && isHex(p[0], 32) && isHex(p[1], 64))) {
    throw new Error('The signatures in this approval are not valid. Sign it again.');
  }
  return { vault: VAULT_ID, farmer: a.farmer, nonce: a.nonce, signatures: pairs as Approval['signatures'] };
}

/** What the signers sign: sha256(nonce as 8 bytes || "verify_farmer" || sha256(xdr((farmer, true)))). */
export function approvalDigest(farmer: string, nonce: bigint): Buffer {
  const number = Buffer.alloc(8);
  new DataView(number.buffer, number.byteOffset).setBigUint64(0, nonce);
  const args = xdr.ScVal.scvVec([Address.fromString(farmer).toScVal(), xdr.ScVal.scvBool(true)]).toXDR();
  return hash(Buffer.concat([number, Buffer.from('verify_farmer'), hash(args)]));
}

/** Why the vault would refuse this approval now, or null. */
export function approvalProblem(approval: Approval, admin: AdminState): string | null {
  if (BigInt(approval.nonce) !== admin.nonce) return 'This approval is out of date, because the co-op has signed something else since. Sign it again.';
  const digest = approvalDigest(approval.farmer, admin.nonce);
  const signers = new Set<string>();
  for (const [key, signature] of approval.signatures) {
    if (!admin.keys.includes(key)) return 'One signature is from a key that is not a co-op signer.';
    if (!Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(Buffer.from(key, 'hex'))).verify(digest, Buffer.from(signature, 'hex'))) {
      return 'One signature does not match this farmer. Sign it again.';
    }
    signers.add(key);
  }
  if (signers.size < admin.threshold) return `This approval has ${signers.size} of the ${admin.threshold} signatures it needs.`;
  return null;
}

/** What the pasted text says. `problem` keeps Submit off. */
export interface Check { approval: Approval | null; problem: string | null }
/** Checks the pasted text against the chosen row and the live signers. `admin` is null while they are being read. */
export function checkPasted(pasted: string, wallet: string, admin: AdminState | 'failed' | null): Check {
  if (!pasted.trim()) return { approval: null, problem: null };
  let approval: Approval;
  try {
    approval = parseApproval(pasted);
  } catch (e) {
    return { approval: null, problem: (e as Error).message };
  }
  if (shortAddress(approval.farmer) !== wallet) return { approval, problem: `This approval is for a different farmer, not ${wallet}.` };
  if (admin === 'failed') return { approval, problem: 'The vault could not be read, so the signatures could not be checked. Try again.' };
  return { approval, problem: admin ? approvalProblem(approval, admin) : 'Checking the signatures…' };
}

export const approvalArgs = (a: Approval): xdr.ScVal[] => [
  xdr.ScVal.scvVec(a.signatures.map((pair) => xdr.ScVal.scvVec(pair.map((hex) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex')))))),
  Address.fromString(a.farmer).toScVal(),
  xdr.ScVal.scvBool(true),
];

// ── Live vault ─────────────────────────────────────────────────────────────

export async function readAdmin(): Promise<AdminState> {
  const [nonce, multisig] = await Promise.all([readVaultWith('admin_nonce'), readVaultWith('get_admin_multisig')]);
  const m = multisig as { keys?: Uint8Array[]; threshold?: number } | null;
  if (typeof nonce !== 'bigint' || !m?.keys?.length || !m.threshold) throw new Error('The co-op signers could not be read');
  return { nonce, keys: m.keys.map((k) => Buffer.from(k).toString('hex')), threshold: Number(m.threshold) };
}

export async function readFarmerVerified(farmer: string): Promise<boolean> {
  const answer = await readVaultWith('is_farmer_verified', Address.fromString(farmer).toScVal());
  if (typeof answer !== 'boolean') throw new Error('The farmer’s status could not be read');
  return answer;
}

// ── Sending ────────────────────────────────────────────────────────────────

export type Outcome =
  | { kind: 'verified'; hash: string }
  /** It may have gone through: look before sending again. */
  | { kind: 'unconfirmed'; hash: string | null }
  | { kind: 'refused'; message: string }
  | { kind: 'busy' };

export interface VerifyDeps {
  readAdmin: () => Promise<AdminState>;
  readVerified: (farmer: string) => Promise<boolean>;
  /** Signs with the officer's wallet and sends. Returns the transaction hash. */
  send: (approval: Approval) => Promise<string>;
  isRejection: (error: unknown) => boolean;
  wait?: (ms: number) => Promise<void>;
}

const text = (e: unknown) => String((e as { message?: unknown })?.message ?? e ?? '');

/** Returns a function that sends one approval at a time: a second click while one is running does nothing. */
export function createVerifier({ readAdmin, readVerified, send, isRejection, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }: VerifyDeps) {
  let running = false;
  const refused = (message: string): Outcome => ({ kind: 'refused', message });

  async function run(approval: Approval, wallet: string): Promise<Outcome> {
    if (shortAddress(approval.farmer) !== wallet) return refused(`This approval is for ${shortAddress(approval.farmer)}, not for ${wallet}.`);
    try {
      if (await readVerified(approval.farmer)) return refused('This farmer is already verified. Nothing was sent.');
      const problem = approvalProblem(approval, await readAdmin());
      if (problem) return refused(problem);
    } catch {
      return refused('The vault could not be read, so nothing was sent. Try again.');
    }

    let sent: string;
    try {
      sent = await send(approval);
    } catch (e) {
      if (isRejection(e)) return refused('You cancelled in your wallet. Nothing was sent.');
      const hashInText = text(e).match(/not confirmed.*?([0-9a-f]{64})/)?.[1];
      if (hashInText) return { kind: 'unconfirmed', hash: hashInText };
      // The network can fail after the transaction left: ask the vault, never guess.
      const now = await readVerified(approval.farmer).catch(() => null);
      if (now === false && /Error\(Contract|Transaction failed: FAILED/.test(text(e))) return refused('The vault refused this approval. The farmer is not verified.');
      return now === false ? refused('It could not be sent. The farmer is not verified. Try again.') : { kind: 'unconfirmed', hash: null };
    }
    // The RPC can be a few seconds behind the transaction it just confirmed.
    for (let i = 0; i < 5; i++) {
      if (await readVerified(approval.farmer).catch(() => false)) return { kind: 'verified', hash: sent };
      await wait(2_000);
    }
    return { kind: 'unconfirmed', hash: sent };
  }

  return async (approval: Approval, wallet: string): Promise<Outcome> => {
    if (running) return { kind: 'busy' };
    running = true;
    try {
      return await run(approval, wallet);
    } finally {
      running = false;
    }
  };
}
