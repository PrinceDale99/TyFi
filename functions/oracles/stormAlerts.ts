import { Address, Contract, Keypair, nativeToScVal, rpc, scValToNative, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { NETWORK_CONFIGS } from '../config';
import { fetchOpenMeteo } from './international_aggregator';
import { BulletinStatus, fetchBulletinStatus } from './pagasaBulletin';
import { PH_REGIONS, PH_REGION_SYMBOLS } from './phRegions';
import { toSymbol } from '../zk/request';

/**
 * Storm-alert oracle: keeps the vault's per-region lock-out in step with
 * PAGASA tropical cyclone bulletins.
 *
 *  - a region under a Tropical Cyclone Wind Signal gets `set_storm_alert`
 *  - a region PAGASA no longer lists, or a bulletin page that says no active
 *    cyclone, gets `clear_storm_alert`
 *  - a fetch or parse that fails NEVER clears anything. An alert then ends only
 *    by expiring (ALERT_TTL_SECS) or through the guardian backup.
 *
 * Runs on a timer (startStormAlertSchedule) or once from the CLI, never inside
 * a request handler. Open-Meteo wind is fetched only to log whether it agrees.
 *
 * Env: DRY_RUN=1 logs the calls it would make; SIMULATE_ALERT=<region[,region]>
 * raises alerts for those regions without reading PAGASA, SIMULATE_ALERT=none
 * behaves as "PAGASA reports no active cyclone".
 */

/** How long an alert we set lasts. Bulletins come about every 6 h; the vault caps alerts at 14 days. */
export const ALERT_TTL_SECS = 12 * 3600;
/** Re-set an alert only when less than this remains, so a run every 15 min does not send a tx every time. */
export const REFRESH_WITHIN_SECS = 6 * 3600;

export const SIMULATED_TYPHOON_ID = 'SIMULATED';

// ---------------------------------------------------------------------------
// Pure planning
// ---------------------------------------------------------------------------

export interface ExistingAlert {
  typhoonId: string;
  expiresAt: number;
  setBy: string;
}

export interface Resolution {
  source: 'pagasa' | 'simulated';
  /** region symbol -> typhoon id, for every region that should be locked. */
  sets: Map<string, string>;
  /**
   * True when `sets` is the complete list: PAGASA said "no active cyclone", or
   * every bulletin was read and says which areas are in force. Only then may
   * an alert for a region missing from `sets` be cleared.
   */
  authoritative: boolean;
  notes: string[];
}

export function resolveStatus(status: BulletinStatus): Resolution {
  if (status.kind === 'none') {
    return { source: 'pagasa', sets: new Map(), authoritative: true, notes: ['PAGASA reports no active tropical cyclone'] };
  }
  if (status.kind === 'unreadable') {
    return { source: 'pagasa', sets: new Map(), authoritative: false, notes: [`bulletin unreadable: ${status.reason}`] };
  }
  const sets = new Map<string, string>();
  const notes: string[] = [];
  let authoritative = true;
  for (const c of status.cyclones) {
    if (c.result.state === 'signals') {
      for (const region of c.result.regions) if (!sets.has(region)) sets.set(region, c.typhoonId);
      notes.push(`${c.name}: wind signals over ${c.result.regions.join(', ')}`);
    } else if (c.result.state === 'lifted') {
      notes.push(`${c.name}: all wind signals lifted`);
    } else {
      authoritative = false;
      notes.push(`${c.name}: bulletin indeterminate (${c.result.reason})`);
    }
  }
  return { source: 'pagasa', sets, authoritative, notes };
}

/** SIMULATE_ALERT=<region[,region]> sets those regions; "none" stands in for "no active cyclone". */
export function simulatedResolution(spec: string): Resolution {
  const trimmed = spec.trim();
  if (trimmed.toLowerCase() === 'none') {
    return { source: 'simulated', sets: new Map(), authoritative: true, notes: ['simulated: no active tropical cyclone'] };
  }
  const regions = trimmed.split(',').map((r) => toSymbol(r.trim())).filter((r) => r.length > 0);
  const sets = new Map(regions.map((r) => [r, SIMULATED_TYPHOON_ID] as [string, string]));
  // Only the listed regions are set; other regions' alerts are left alone.
  return { source: 'simulated', sets, authoritative: false, notes: [`simulated: wind signal over ${regions.join(', ')}`] };
}

export type Action =
  | { type: 'set'; region: string; typhoonId: string; expiresAt: number }
  | { type: 'clear'; region: string }
  | { type: 'skip'; region: string; reason: string };

/**
 * Decides what to send. `existing` holds the ACTIVE (unexpired) alert per
 * region as the vault reports it, or null. Idempotent: running it again after
 * its actions were applied yields only skips.
 */
export function planActions(
  res: Resolution,
  existing: Record<string, ExistingAlert | null>,
  ctx: { oracleAddress: string; nowSec: number },
): Action[] {
  const actions: Action[] = [];
  const regions = [...new Set([...PH_REGION_SYMBOLS, ...res.sets.keys(), ...Object.keys(existing)])];

  for (const region of regions) {
    const alert = existing[region] ?? null;
    const typhoonId = res.sets.get(region);

    if (typhoonId !== undefined) {
      // An equal or later alert already covers us: nothing to do.
      if (alert && alert.expiresAt >= ctx.nowSec + REFRESH_WITHIN_SECS) {
        actions.push({ type: 'skip', region, reason: 'an equal or later alert already exists' });
      } else {
        actions.push({ type: 'set', region, typhoonId, expiresAt: ctx.nowSec + ALERT_TTL_SECS });
      }
      continue;
    }

    if (!alert) continue; // nothing set, nothing wanted
    if (!res.authoritative) {
      actions.push({ type: 'skip', region, reason: 'PAGASA status not authoritative this run; not clearing' });
    } else if (alert.setBy !== ctx.oracleAddress) {
      actions.push({ type: 'skip', region, reason: 'alert was set by someone else (guardian or another oracle); not clearing' });
    } else {
      actions.push({ type: 'clear', region });
    }
  }
  return actions;
}

// ---------------------------------------------------------------------------
// Vault access (testnet)
// ---------------------------------------------------------------------------

export interface VaultIo {
  /** The active alert for a region, or null (none, or expired). */
  readAlert(region: string): Promise<ExistingAlert | null>;
  setAlert(region: string, typhoonId: string, expiresAt: number): Promise<string>;
  clearAlert(region: string): Promise<string>;
}

export interface VaultConfig {
  rpcUrl: string;
  passphrase: string;
  vaultContractId: string;
  oracle: Keypair;
}

const POLL_INTERVAL_MS = 1500;
const POLL_ATTEMPTS = 40;

export function stellarVaultIo(cfg: VaultConfig): VaultIo {
  const server = new rpc.Server(cfg.rpcUrl);
  const vault = new Contract(cfg.vaultContractId);
  const symbol = (s: string) => xdr.ScVal.scvSymbol(s);
  const oracleAddr = new Address(cfg.oracle.publicKey()).toScVal();

  async function build(op: xdr.Operation) {
    const source = await server.getAccount(cfg.oracle.publicKey());
    return new TransactionBuilder(source, { fee: '1000000', networkPassphrase: cfg.passphrase }).addOperation(op).setTimeout(60).build();
  }

  async function send(method: string, ...args: xdr.ScVal[]): Promise<string> {
    const tx = await build(vault.call(method, oracleAddr, ...args));
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`Simulation failed: ${sim.error}`);
    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(cfg.oracle);
    const sent = await server.sendTransaction(prepared);
    if (sent.status === 'ERROR') throw new Error(`sendTransaction rejected: ${sent.errorResult?.toXDR('base64') ?? 'unknown'}`);
    for (let i = 0; i < POLL_ATTEMPTS; i++) {
      const res = await server.getTransaction(sent.hash);
      if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) return sent.hash;
      if (res.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`Transaction ${sent.hash} failed on-chain`);
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
    throw new Error(`Transaction ${sent.hash} not confirmed after ${(POLL_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s`);
  }

  return {
    async readAlert(region) {
      const tx = await build(vault.call('get_storm_alert', symbol(region)));
      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(`get_storm_alert simulation failed: ${sim.error}`);
      const retval = sim.result?.retval;
      if (!retval || retval.switch().name === 'scvVoid') return null;
      const a = scValToNative(retval) as { typhoon_id: string; expires_at: bigint | number; set_by: string };
      return { typhoonId: String(a.typhoon_id), expiresAt: Number(a.expires_at), setBy: String(a.set_by) };
    },
    setAlert: (region, typhoonId, expiresAt) =>
      send('set_storm_alert', symbol(region), symbol(typhoonId), nativeToScVal(BigInt(expiresAt), { type: 'u64' })),
    clearAlert: (region) => send('clear_storm_alert', symbol(region)),
  };
}

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------

export interface CycleDeps {
  io: VaultIo;
  oracleAddress: string;
  fetchStatus?: () => Promise<BulletinStatus>;
  nowSec?: () => number;
  dryRun?: boolean;
  /** SIMULATE_ALERT value; skips PAGASA when set. */
  simulate?: string;
  /** Open-Meteo wind (km/h) near a region, or null; used only for a log line. */
  windCheck?: (lat: number, lon: number) => Promise<number | null>;
  log?: (message: string) => void;
}

export interface ActionResult {
  action: Action;
  txHash?: string;
  error?: string;
  dryRun?: boolean;
}

export interface CycleReport {
  source: Resolution['source'];
  authoritative: boolean;
  notes: string[];
  results: ActionResult[];
}

const defaultWindCheck = async (lat: number, lon: number) => {
  try {
    return (await fetchOpenMeteo(lat, lon)).windSpeedKmh;
  } catch {
    return null;
  }
};

export async function runStormAlertCycle(deps: CycleDeps): Promise<CycleReport> {
  const log = deps.log ?? (() => {});
  const nowSec = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  const windCheck = deps.windCheck ?? defaultWindCheck;

  const res = deps.simulate !== undefined
    ? simulatedResolution(deps.simulate)
    : resolveStatus(await (deps.fetchStatus ?? fetchBulletinStatus)());
  for (const note of res.notes) log(`[storm-alerts] ${note}`);

  const scan = [...new Set([...PH_REGION_SYMBOLS, ...res.sets.keys()])];
  const existing: Record<string, ExistingAlert | null> = {};
  for (const region of scan) existing[region] = await deps.io.readAlert(region);

  const actions = planActions(res, existing, { oracleAddress: deps.oracleAddress, nowSec });
  const results: ActionResult[] = [];

  for (const action of actions) {
    if (action.type === 'skip') {
      log(`[storm-alerts] skip ${action.region}: ${action.reason}`);
      results.push({ action });
      continue;
    }

    if (action.type === 'set') {
      const coords = PH_REGIONS.find((r) => r.symbol === action.region);
      if (coords) {
        const wind = await windCheck(coords.lat, coords.lon);
        log(
          wind === null
            ? `[storm-alerts] cross-check ${action.region}: Open-Meteo unavailable`
            : `[storm-alerts] cross-check ${action.region}: Open-Meteo wind ${wind} km/h (log only; PAGASA decides)`,
        );
      }
    }

    const what = action.type === 'set' ? `set_storm_alert(${action.region}, ${action.typhoonId}, ${action.expiresAt})` : `clear_storm_alert(${action.region})`;
    if (deps.dryRun) {
      log(`[storm-alerts] DRY_RUN would call ${what}`);
      results.push({ action, dryRun: true });
      continue;
    }
    try {
      const txHash = action.type === 'set'
        ? await deps.io.setAlert(action.region, action.typhoonId, action.expiresAt)
        : await deps.io.clearAlert(action.region);
      log(`[storm-alerts] ${what} -> ${txHash}`);
      results.push({ action, txHash });
    } catch (err: any) {
      log(`[storm-alerts] ${what} FAILED: ${err?.message ?? err}`);
      results.push({ action, error: String(err?.message ?? err) });
    }
  }
  return { source: res.source, authoritative: res.authoritative, notes: res.notes, results };
}

// ---------------------------------------------------------------------------
// Scheduling and CLI
// ---------------------------------------------------------------------------

function envDeps(log: (m: string) => void): CycleDeps {
  const secret = process.env.ORACLE_SECRET_KEY;
  if (!secret) throw new Error('ORACLE_SECRET_KEY is not set');
  const oracle = Keypair.fromSecret(secret);
  const net = NETWORK_CONFIGS.testnet; // testnet only: this module has no mainnet configuration
  return {
    io: stellarVaultIo({ rpcUrl: net.rpcUrl, passphrase: net.passphrase, vaultContractId: net.vaultContractId, oracle }),
    oracleAddress: oracle.publicKey(),
    dryRun: process.env.DRY_RUN === '1',
    simulate: process.env.SIMULATE_ALERT || undefined,
    log,
  };
}

let running = false;

/**
 * Starts the periodic run. Opt-in via STORM_ALERTS_ENABLED=1; called once at
 * server start, so it never runs in a request path. One PAGASA fetch per run.
 */
export function startStormAlertSchedule(intervalMs = Number(process.env.STORM_ALERT_INTERVAL_MS) || 15 * 60 * 1000): NodeJS.Timeout {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runStormAlertCycle(envDeps((m) => console.log(m)));
    } catch (err: any) {
      console.error(`[storm-alerts] run failed: ${err?.message ?? err}`);
    } finally {
      running = false;
    }
  };
  console.log(`[storm-alerts] scheduled every ${Math.round(intervalMs / 60000)} min (DRY_RUN=${process.env.DRY_RUN === '1' ? 1 : 0})`);
  setTimeout(tick, 30_000);
  return setInterval(tick, intervalMs);
}

if (require.main === module) {
  runStormAlertCycle(envDeps((m) => console.log(m)))
    .then((report) => console.log(JSON.stringify(report, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2)))
    .catch((err) => {
      console.error(err?.message ?? err);
      process.exit(1);
    });
}
