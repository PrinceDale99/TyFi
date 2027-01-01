/**
 * Builds functions/data/transparency-seed.json: the vault events the RPC has
 * forgotten or is about to. Reads only; sends nothing and needs no key.
 *
 *   npx ts-node --transpile-only scripts/buildTransparencySeed.ts "<folder with the saved RPC answers>"
 *
 * Sources:
 *  - Week 2: the saved getEvents answer. Each event must appear, byte for byte,
 *    in the saved transaction with the same hash and ledger.
 *  - Month 1 and Week 1: Stellar Expert's index. Each event must fit a successful
 *    transaction on Horizon that called the matching vault function.
 *  - Verifications from before `farmer_verified` existed: the transactions in
 *    the evidence files, checked on Horizon. They are marked source "transaction".
 * The script stops if any check fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Address, Networks, Operation, Transaction, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import { ChainEvent, RawChainEvent, decodeChainEvent, ledgerOfCursor } from '../chainEventDecode';
import { NETWORK_CONFIGS } from '../config';

const VAULT = NETWORK_CONFIGS.testnet.vaultContractId;
const EXPERT = 'https://api.stellar.expert';
const HORIZON = NETWORK_CONFIGS.testnet.horizonUrl;
const deployments = path.join(__dirname, '../../contracts/deployments');
const snapshotDir = process.argv[2];
if (!snapshotDir) throw new Error('Pass the folder with vault-events-snapshot.json and vault-tx-snapshot.json');

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const getJson = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json() as Promise<any>;
};
const need = (ok: unknown, what: string) => {
  if (!ok) throw new Error(`CHECK FAILED: ${what}`);
};

/** Steps of an evidence file by transaction hash. */
const evidence = new Map<string, { file: string; step: string; farmer?: string }>();
for (const file of ['week4-e2e-testnet.json', 'month2-week1-testnet.json', 'month2-week2-testnet.json']) {
  const json = readJson(path.join(deployments, file));
  const walk = (o: any): void => {
    if (!o || typeof o !== 'object') return;
    if (typeof o.txHash === 'string') evidence.set(o.txHash, { file, step: o.step, farmer: o.farmer ?? json.wallet });
    Object.values(o).forEach(walk);
  };
  walk(json);
}
