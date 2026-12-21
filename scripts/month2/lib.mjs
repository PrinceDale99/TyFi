// Month 2 / week 1 helpers: admin and guardian multisig signatures that bind
// the arguments the vault binds, built on the week 4 CLI helpers. Secrets stay
// in the Stellar CLI keystore; nothing here reads or writes a key file.
import crypto from 'node:crypto';
import { Keypair, xdr, nativeToScVal } from '@stellar/stellar-sdk';
import { ID, VAULT, secretOf, view } from '../week4/lib.mjs';

export * from '../week4/lib.mjs';

/** stellar CLI identities for the three team test guardians (threshold 2). */
export const GUARDIAN_IDS = ['w1_guardian_1', 'w1_guardian_2', 'w1_guardian_3'];
/** Throwaway demo farmers: existing funded testnet identities. */
export const FARMER_IDS = ['user_1', 'user_2', 'user_3'];

const sha256 = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts)).digest();
const u64be = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};
const unquote = (s) => s.replace(/"/g, '');
const pair = (identity, digest) => {
  const kp = Keypair.fromSecret(secretOf(identity));
  return [kp.rawPublicKey().toString('hex'), kp.sign(digest).toString('hex')];
};

export const rawPublicKey = (identity) => Keypair.fromSecret(secretOf(identity)).rawPublicKey().toString('hex');

/** Admin multisig: sha256(admin_nonce_be || fn_name), fn_name may be raw bytes. */
export function adminSignaturesFor(fnName) {
  const nonce = BigInt(unquote(view(VAULT, 'admin_nonce')));
  return JSON.stringify([pair(ID.admin, sha256(u64be(nonce), Buffer.from(fnName)))]);
}

/** XDR of a Rust tuple / Vec of ScVals, as `(a, b).to_xdr(env)` produces. */
export const tupleXdr = (...items) => xdr.ScVal.scvVec(items).toXDR();
export const symbolScVal = (s) => xdr.ScVal.scvSymbol(s);
export const u64ScVal = (n) => nativeToScVal(BigInt(n), { type: 'u64' });
export const u32ScVal = (n) => xdr.ScVal.scvU32(n);
export const bytesScVal = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));

/** `set_guardians` binds (keys, threshold): fn_name = "set_guardians" || sha256(xdr((keys, threshold))). */
export function adminSignaturesSetGuardians(keysHex, threshold) {
  const argsHash = sha256(tupleXdr(xdr.ScVal.scvVec(keysHex.map(bytesScVal)), u32ScVal(threshold)));
  return adminSignaturesFor(Buffer.concat([Buffer.from('set_guardians'), argsHash]));
}

/** Guardian multisig: sha256(guardian_nonce_be || fn_name || args_xdr), one pair per signer. */
export function guardianSignatures(identities, fnName, argsXdr) {
  const nonce = BigInt(unquote(view(VAULT, 'get_guardian_nonce')));
  const digest = sha256(u64be(nonce), Buffer.from(fnName), argsXdr);
  return JSON.stringify(identities.map((id) => pair(id, digest)));
}
