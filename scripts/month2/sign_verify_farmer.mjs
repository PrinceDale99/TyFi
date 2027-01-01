// Signs one approval to verify a farmer, for the co-op console (/console).
// Run it on the computer that holds the co-op admin key. It sends nothing.
//
//   node scripts/month2/sign_verify_farmer.mjs G...          the farmer's full address
//   node scripts/month2/sign_verify_farmer.mjs GABC…WXYZ     short address from the queue:
//        looks the full one up with the Firebase key in functions/.env
//
// The key stays in the Stellar CLI keystore (ADMIN_IDENTITY, default "admin").
// Only the public key and the signature are printed.
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { ID, VAULT, adminDigest, root, secretOf, sv, view } from './lib.mjs';

export const isWallet = (a) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const ends = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** What the console expects. `farmer` and `nonce` are both inside the signature. */
export function approvalFor(farmer, nonce, signers) {
  const digest = adminDigest(nonce, 'verify_farmer', [sv.address(farmer), sv.bool(true)]);
  return {
    action: 'verify_farmer', network: 'testnet', vault: VAULT, farmer, isVerified: true, nonce: String(nonce),
    signatures: signers.map((kp) => [kp.rawPublicKey().toString('hex'), kp.sign(digest).toString('hex')]),
  };
}

/** The one wallet in `addresses` that a short address stands for. Stops when there is none, or more than one. */
export function pickByShort(short, addresses) {
  const wanted = short.replace('...', '…');
  const found = [...new Set(addresses)].filter((a) => isWallet(a) && ends(a) === wanted);
  if (found.length !== 1) throw new Error(found.length ? `${found.length} wallets look like ${short}. Ask the farmer for the full address and use that.` : `No wallet in the queue looks like ${short}.`);
  return found[0];
}

async function lookUp(short) {
  const require = createRequire(path.join(root, 'functions', 'package.json'));
  require('dotenv').config({ path: path.join(root, 'functions', '.env'), quiet: true });
  const { FIREBASE_PROJECT_ID: projectId, FIREBASE_CLIENT_EMAIL: clientEmail, FIREBASE_PRIVATE_KEY: key } = process.env;
  if (!projectId || !clientEmail || !key) throw new Error('functions/.env has no Firebase key here. Use the full address instead.');
  const admin = require('firebase-admin');
  const app = admin.initializeApp({ credential: admin.credential.cert({ projectId, clientEmail, privateKey: key.replace(/\\n/g, '\n') }) });
  try {
    const rows = await admin.firestore().collection('subsidy_requests').where('network', '==', 'testnet').select('farmerAddress').get();
    return pickByShort(short, rows.docs.map((d) => String(d.get('farmerAddress'))));
  } finally {
    await app.delete();
  }
}

async function main() {
  const given = process.argv[2] ?? '';
  const short = /^[GC][A-Z2-7]{3}(…|\.\.\.)[A-Z2-7]{4}$/.test(given);
  if (!short && !isWallet(given)) throw new Error('Usage: node scripts/month2/sign_verify_farmer.mjs <farmer wallet address>');
  const farmer = short ? await lookUp(given) : given;

  if (view(VAULT, 'is_farmer_verified', ['--farmer', farmer]) === 'true') throw new Error(`${farmer} is already verified. Nothing to sign.`);
  const nonce = view(VAULT, 'admin_nonce').replace(/"/g, '');
  const { keys, threshold } = JSON.parse(view(VAULT, 'get_admin_multisig'));
  const signer = Keypair.fromSecret(secretOf(ID.admin));
  const mine = signer.rawPublicKey().toString('hex');
  if (!keys.includes(mine)) throw new Error(`The "${ID.admin}" key is not one of the vault's ${keys.length} signers.`);

  console.log(`\nYou are about to approve this farmer on the testnet vault:\n\n  Farmer   ${farmer}\n  Vault    ${VAULT}\n  Number   ${nonce}\n  Signer   ${mine} (${threshold} of ${keys.length} needed)\n`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const typed = (await prompt.question('Paste the full address the farmer gave you, to confirm: ')).trim();
  prompt.close();
  if (typed !== farmer) throw new Error('That is not the same address. Nothing was signed.');

  console.log(`\nCopy everything between the lines into the co-op console:\n----------\n${JSON.stringify(approvalFor(farmer, nonce, [signer]))}\n----------`);
  if (threshold > 1) console.log(`This is 1 of the ${threshold} signatures needed. Each signer runs this, then put all pairs in one "signatures" list.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`\n${e.message}`); process.exitCode = 1; });
}
