// Cancel a held payout with the guardian multisig, before its dispute window ends.
//
//   node scripts/month2/guardian_cancel.mjs <typhoon_id> <region> [--dry-run]
//
// Signers are stellar CLI identities. The default is the first two team test
// guardians; override with GUARDIANS=id1,id2. SOURCE (default: deployer) only
// pays the fee and has no authority. --dry-run simulates the call against the
// live vault and sends nothing. It also works with no hold to cancel: the vault
// checks signatures and nonce first, so error 24 or 25 means they were accepted.
import { spawnSync } from 'node:child_process';
import { GUARDIAN_IDS, ID, NET, VAULT, cancelHoldArgs, explorerTx, guardianSignatures, invokeVault, view } from './lib.mjs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const [typhoonId, region, ...extra] = args.filter((a) => a !== '--dry-run');
const SYMBOL = /^[A-Za-z0-9_]{1,32}$/;
if (!SYMBOL.test(typhoonId ?? '') || !SYMBOL.test(region ?? '') || extra.length) {
  console.error('Usage: node scripts/month2/guardian_cancel.mjs <typhoon_id> <region> [--dry-run]');
  process.exit(2);
}
const guardians = process.env.GUARDIANS?.split(',').map((s) => s.trim()).filter(Boolean) ?? GUARDIAN_IDS.slice(0, 2);
const source = process.env.SOURCE || ID.deployer;

const key = ['--typhoon_id', typhoonId, '--region', region];
const readHold = () => JSON.parse(view(VAULT, 'get_consensus_hold', key));
const show = (label, h) => console.log(`${label}:`, JSON.stringify(h), h ? `(releases ${new Date(Number(h.release_at) * 1000).toISOString()})` : '');

const before = readHold();
show('Hold before', before);
if (!before && !dryRun) {
  console.error('Nothing to cancel: this typhoon and region have no hold (contract error 24).');
  process.exit(1);
}
if (!dryRun && (before.cancelled || Date.now() / 1000 >= Number(before.release_at))) {
  console.error('Too late: the hold is already cancelled or released (contract error 25).');
  process.exit(1);
}

console.log(`Signing with ${guardians.join(', ')} at guardian nonce ${view(VAULT, 'get_guardian_nonce')}`);
const signatures = guardianSignatures(guardians, 'guardian_cancel_hold', cancelHoldArgs(typhoonId, region));
const call = ['--signatures', signatures, ...key];

if (dryRun) {
  const res = spawnSync('stellar', ['contract', 'invoke', '--id', VAULT, '--source', source, ...NET, '--send=no', '--', 'guardian_cancel_hold', ...call], { encoding: 'utf8' });
  const code = Number(res.stderr.match(/Error\(Contract, #(\d+)\)/)?.[1]);
  if (res.status === 0) console.log('Dry run: the vault would accept this cancel. Nothing was sent.');
  else if (code === 24) console.log('Dry run: signatures and nonce accepted, but there is no hold to cancel (error 24). Nothing was sent.');
  else if (code === 25) console.log('Dry run: signatures and nonce accepted, but the hold is already cancelled or released (error 25). Nothing was sent.');
  else {
    console.error(`Dry run: the vault refused the call.\n${res.stderr.trim().split('\n').slice(0, 4).join('\n')}`);
    process.exit(1);
  }
} else {
  const { hash } = invokeVault(source, 'guardian_cancel_hold', call);
  console.log(`Cancelled: ${explorerTx(hash)}`);
  const after = readHold();
  show('Hold after', after);
  if (!after?.cancelled) {
    console.error('The transaction went through but the hold does not read as cancelled. Check the link above.');
    process.exit(1);
  }
}
