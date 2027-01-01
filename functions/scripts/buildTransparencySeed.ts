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

/** A successful vault call on Horizon: its function, arguments, ledger and time. */
async function vaultCall(hash: string) {
  const tx = await getJson(`${HORIZON}/transactions/${hash}`);
  need(tx.successful, `${hash} succeeded`);
  const parsed = TransactionBuilder.fromXDR(tx.envelope_xdr, Networks.TESTNET);
  const inner = ('innerTransaction' in parsed ? parsed.innerTransaction : parsed) as Transaction;
  const op = inner.operations[0] as Operation.InvokeHostFunction;
  const call = op.func.invokeContract();
  need(Address.fromScAddress(call.contractAddress()).toString() === VAULT, `${hash} calls the vault`);
  return {
    fn: call.functionName().toString(),
    args: call.args().map((a) => scValToNative(a)) as unknown[],
    ledger: tx.ledger as number,
    at: new Date(tx.created_at).toISOString(),
    toid: BigInt(tx.paging_token),
  };
}

const CALLS: Record<string, string[]> = {
  storm_alert_set: ['set_storm_alert', 'guardian_set_storm_alert'],
  storm_alert_cleared: ['clear_storm_alert', 'guardian_clear_storm_alert'],
  consensus_reached: ['submit_weather_report', 'submit_weather_report_zk', 'submit_weather_report_noir'],
  payout_claimed: ['claim_payout'],
};

async function main() {
  const out = new Map<string, ChainEvent>();
  const report: string[] = [];
  const add = (e: ChainEvent, check: string) => {
    out.set(e.id, e);
    const ev = evidence.get(e.txHash);
    report.push(`${e.at} ${e.type.padEnd(20)} ${e.txHash.slice(0, 8)} ${e.source.padEnd(14)} ${check}; ${ev ? `${ev.file} "${ev.step}"` : 'not in an evidence file'}`);
  };

  // Week 2: saved RPC answers.
  const saved = readJson(path.join(snapshotDir, 'vault-events-snapshot.json'));
  const savedTx = readJson(path.join(snapshotDir, 'vault-tx-snapshot.json'));
  need(saved.contractId === VAULT, 'the snapshot is of this vault');
  for (const raw of saved.events as RawChainEvent[]) {
    const e = decodeChainEvent(raw, 'saved_snapshot');
    const tx = savedTx[raw.txHash];
    need(tx?.status === 'SUCCESS' && tx.ledger === raw.ledger && new Date(Number(tx.createdAt) * 1000).getTime() === new Date(raw.ledgerClosedAt).getTime(), `${raw.id} matches its transaction's ledger and time`);
    const emitted = (tx.events.contractEventsXdr as string[][]).flat().map((x) => xdr.ContractEvent.fromXDR(x, 'base64').body().v0());
    need(emitted.some((b) => b.data().toXDR('base64') === raw.value && JSON.stringify(b.topics().map((t) => t.toXDR('base64'))) === JSON.stringify(raw.topic)), `${raw.id} is in its transaction`);
    if (e) add(e, 'same bytes in the saved transaction');
  }

  // Everything older: Stellar Expert, newest first.
  const records: any[] = [];
  let url = `/explorer/testnet/contract/${VAULT}/events?limit=200&order=desc`;
  for (;;) {
    const page = await getJson(EXPERT + url);
    if (!page._embedded.records.length) break;
    records.push(...page._embedded.records);
    url = page._links.next.href;
  }
  for (const r of records) {
    // Stellar Expert counts operations from 1, the RPC from 0.
    const [toid, index] = r.id.split('-');
    const id = `${String(BigInt(toid) - 1n).padStart(19, '0')}-${index.padStart(10, '0')}`;
    const ledger = ledgerOfCursor(id);
    const raw = { id, ledger, ledgerClosedAt: new Date(r.ts * 1000).toISOString(), txHash: '0'.repeat(64), topic: r.topicsXdr, value: r.bodyXdr };
    if (out.has(id) || !decodeChainEvent(raw, 'stellar_expert')) continue;
    raw.txHash = (await getJson(`${EXPERT}/explorer/testnet/tx/${BigInt(toid) - 1n}`)).hash;
    const e = decodeChainEvent(raw, 'stellar_expert')!;
    const call = await vaultCall(e.txHash);
    need(call.ledger === ledger && call.at === e.at, `${id} matches its transaction's ledger and time`);
    need(CALLS[e.type]?.includes(call.fn), `${id}: ${call.fn} can emit ${e.type}`);
    for (const v of [e.region, e.typhoonId, e.data.farmer, e.data.farmId].filter(Boolean)) need(call.args.includes(v), `${id}: ${v} is an argument of ${call.fn}`);
    if (e.data.expiresAt) need(call.args.includes(BigInt(e.data.expiresAt)), `${id}: expiry is an argument`);
    add(e, `${call.fn} on Horizon`);
  }

  // Verifications made before the vault announced them.
  for (const [hash, { step, farmer }] of evidence) {
    if (!step?.startsWith('verify_farmer')) continue;
    const call = await vaultCall(hash);
    const [, who, isVerified] = call.args;
    need(call.fn === 'verify_farmer' && who === farmer && isVerified === true, `${hash} verifies ${farmer}`);
    add({
      id: `${String(call.toid).padStart(19, '0')}-tx`, type: 'farmer_verified', ledger: call.ledger, at: call.at, txHash: hash,
      region: null, typhoonId: null, data: { farmer, isVerified: true }, source: 'transaction',
    }, 'verify_farmer on Horizon');
  }

  const events = [...out.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const seed = { contractId: VAULT, coveredThroughLedger: saved.savedAtLedger, savedAt: new Date(saved.savedAt).toISOString(), events };
  fs.writeFileSync(path.join(__dirname, '../data/transparency-seed.json'), `${JSON.stringify(seed, null, 2)}\n`);
  console.log(report.sort().join('\n'));
  console.log(`${events.length} events saved, ${records.length} Stellar Expert records read, covered through ledger ${seed.coveredThroughLedger}. All checks passed.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
