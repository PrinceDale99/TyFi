#!/usr/bin/env node
// Checks contracts/deployments/current.json against the chain: every active
// contract must exist and run the recorded WASM hash. Also reports instances
// whose TTL has lapsed (archived), which need a restore before they can be called.
//
//   node scripts/verify_deployments.mjs
//
// Exits 1 if any address is missing or runs a different WASM than recorded.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Contract, rpc } from '@stellar/stellar-sdk';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const current = JSON.parse(readFileSync(path.join(root, 'contracts/deployments/current.json'), 'utf8'));
const server = new rpc.Server(current.rpcUrl);
const { sequence: latest } = await server.getLatestLedger();

let failed = false;
for (const [name, c] of Object.entries(current.contracts)) {
  if (!c.address) continue; // e.g. smart_wallet: one instance per user
  const { entries } = await server.getLedgerEntries(new Contract(c.address).getFootprint());
  if (!entries.length) {
    console.log(`FAIL  ${name} ${c.address}: not found on ${current.network}`);
    failed = true;
    continue;
  }
  const entry = entries[0];
  const hash = entry.val.contractData().val().instance().executable().wasmHash().toString('hex');
  const archived = !entry.liveUntilLedgerSeq || entry.liveUntilLedgerSeq < latest;
  if (hash !== c.wasmHash) {
    console.log(`FAIL  ${name} ${c.address}: on-chain WASM ${hash}, current.json says ${c.wasmHash}`);
    failed = true;
  } else {
    console.log(`ok    ${name} ${c.address}${archived ? '  (archived: restore before use)' : ''}`);
  }
}
process.exit(failed ? 1 : 0);
