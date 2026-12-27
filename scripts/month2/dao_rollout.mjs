// Month 2: move governance to a new DAO contract. TESTNET ONLY.
//
//   node scripts/month2/dao_rollout.mjs revoke-old [--dry-run]
//     Takes the Executor role away from two wallets on the OLD DAO. Touches
//     nothing else there. --dry-run only simulates.
//
// Safe to run again: the chain is read first, and a role that is already gone is
// not revoked again. A send that was interrupted stops the script until a person
// has checked the chain.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { rpc } from '@stellar/stellar-sdk';
import { ID, NET, TxLog, addressOf, root, sourceArgs, view } from './lib.mjs';

/** The September DAO. Fixed here on purpose: the shared DAO constant will move to the new one. */
const OLD_DAO = 'CB3A3IZMHF7EUM75CP5FFA6XZNABLRZAT5JL6XC4SZX3FWGRVMQM6KPY';
const REVOKE = [
  'CBC6URNHFXRGCOT5U3H7H2WH5SE5X43EE3XMMDAEXWAWDBCLJ6IOLTE2',
  'CC3URXMR75TCD46NCPRSRSFQ7ZITAPDGX6VPERNRXSSHYT3N25MFPHDO',
];
/** Roles that must not change on the old DAO. */
const KEEP = {
  GA4M2FME27D2IG7W5AFMZCVUJ2U67PIIYIRGJNSAUCFY6NZHYE7KSVSV: 'Admin',
  GAQLUBJ44ZQFRLQD44KB5ZMVDJNVDJXUIVH7R7JCGX2ZQKECOQ3RHVT5: 'Proposer',
  CCMMEA3XNM2OMEOBRU7PO2ZWQUD4BD3NQDPLPMM6MGMFRRASK4CPFIB5: 'Executor',
};

const log = new TxLog(path.join(root, 'contracts', 'deployments', 'month2-dao-testnet.json'), { network: 'testnet', oldDao: OLD_DAO, steps: [] });
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const dryRun = process.argv.includes('--dry-run');
const stop = (why) => { throw new Error(`STOP: ${why}`); };
const role = (dao, address) => JSON.parse(view(dao, 'get_role', ['--addr', address]) || 'null');
const proposals = (dao) => {
  const count = Number(view(dao, 'get_proposal_count').replace(/"/g, ''));
  return Array.from({ length: count }, (_, i) => JSON.parse(view(dao, 'get_proposal_status', ['--proposal_id', String(i + 1)])));
};
const call = (dao, fn, args, send) => spawnSync('stellar', ['contract', 'invoke', '--id', dao, ...sourceArgs(ID.deployer), ...NET, `--send=${send}`, '--', fn, ...args], { encoding: 'utf8' });

/** Simulates, then sends once. The hash is the CLI's own, confirmed on the RPC. */
async function simulateAndSend(step, dao, fn, args, details) {
  const sim = call(dao, fn, args, 'no');
  if (sim.status !== 0) stop(`${step} is refused in simulation:\n${sim.stderr.trim().split('\n').slice(0, 4).join('\n')}`);
  console.log(`  simulation ok: ${step}`);
  if (dryRun) return;
  if (log.data.sending) stop(`${log.data.sending} was being sent when an earlier run ended. Check the chain first.`);
  log.data.sending = step;
  log.save();
  const res = call(dao, fn, args, 'yes');
  const hash = res.stderr.match(/\b[0-9a-f]{64}\b/)?.[0];
  if (res.status !== 0 || !hash) stop(`${step} did not finish${hash ? ` (${hash})` : ''}:\n${res.stderr.trim().split('\n').slice(0, 4).join('\n')}`);
  let tx = await server.getTransaction(hash);
  for (let i = 0; i < 20 && tx.status === 'NOT_FOUND'; i++) {
    await new Promise((r) => setTimeout(r, 1_000));
    tx = await server.getTransaction(hash);
  }
  if (tx.status !== 'SUCCESS') stop(`${step} ${hash} is ${tx.status}`);
  delete log.data.sending;
  log.record(step, { hash, actor: ID.deployer, ledger: tx.ledger, closedAt: new Date(Number(tx.createdAt) * 1000).toISOString(), contract: dao, ...details });
}

const stages = {
  async 'revoke-old'() {
    const before = proposals(OLD_DAO);
    for (const target of REVOKE) {
      const held = role(OLD_DAO, target);
      if (held === null) { console.log(`• ${target.slice(0, 8)}… has no role, nothing to do`); continue; }
      if (held !== 'Executor') stop(`${target} holds ${held}, expected Executor`);
      await simulateAndSend(`old_dao_revoke_${target.slice(0, 8)}`, OLD_DAO, 'revoke_role', ['--caller', addressOf(ID.deployer), '--target', target], { target, roleBefore: held });
      if (!dryRun && role(OLD_DAO, target) !== null) stop(`${target} still has a role`);
    }
    for (const [address, want] of Object.entries(KEEP)) if (role(OLD_DAO, address) !== want) stop(`${address} no longer holds ${want}`);
    if (JSON.stringify(proposals(OLD_DAO)) !== JSON.stringify(before)) stop('a proposal status changed');
    console.log(`Roles now: ${REVOKE.map((a) => `${a.slice(0, 8)}… ${role(OLD_DAO, a)}`).join(', ')}. Other roles and proposals unchanged: ${before.join(', ')}`);
  },
};

const stage = process.argv[2];
if (!Object.hasOwn(stages, stage ?? '')) {
  console.error(`Usage: node scripts/month2/dao_rollout.mjs <${Object.keys(stages).join(' | ')}> [--dry-run]`);
  process.exit(2);
}
try {
  await stages[stage]();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
