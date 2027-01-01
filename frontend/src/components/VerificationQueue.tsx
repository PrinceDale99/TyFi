import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, ExternalLink, HelpCircle, Loader2, RefreshCw } from 'lucide-react';
import { formatManila } from '../lib/stormLockout';
import { VAULT_ID, txUrl } from '../lib/transparency';
import { fetchQueue, type Queue, type QueueFarmer } from '../lib/verificationQueue';
import { approvalArgs, checkPasted, createVerifier, readAdmin, readFarmerVerified, type AdminState, type Approval, type Check, type Outcome } from '../lib/verifyFarmer';

const BUTTON = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:cursor-not-allowed disabled:opacity-50';
const PRIMARY = `${BUTTON} bg-sky-400 text-slate-950 hover:bg-sky-300`;
const PLAIN = `${BUTTON} border border-white/20 text-white hover:bg-white/10`;

const STATUS = {
  waiting: [Clock, 'Waiting', 'border-amber-500/40 text-amber-200'],
  verified: [CheckCircle2, 'Verified', 'border-emerald-500/40 text-emerald-200'],
  unavailable: [HelpCircle, 'Unavailable', 'border-slate-500/50 text-slate-200'],
} as const;

const FarmerStatus: React.FC<{ status: QueueFarmer['status'] }> = ({ status }) => {
  const [Icon, words, tone] = STATUS[status];
  return <span className={`inline-flex items-center gap-1.5 rounded-lg border bg-white/5 px-2.5 py-1 text-sm font-bold ${tone}`}><Icon size={15} aria-hidden="true" /> {words}</span>;
};

export interface QueueViewProps {
  queue: Queue | 'failed' | null;
  selected: number | null;
  pasted: string;
  check: Check;
  officer: string | null;
  walletError: string | null;
  sending: boolean;
  outcome: Outcome | null;
  onReload: () => void;
  onSelect: (index: number | null) => void;
  onPaste: (text: string) => void;
  onConnect: () => void;
  onSubmit: () => void;
}

const TxLink: React.FC<{ hash: string }> = ({ hash }) => (
  <a href={txUrl(hash)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-sky-300 underline underline-offset-4 hover:text-sky-200">
    <ExternalLink size={14} aria-hidden="true" /> View transaction on Stellar Expert <span className="font-mono">{hash.slice(0, 8)}…</span><span className="sr-only">(opens in a new tab)</span>
  </a>
);

const Result: React.FC<{ outcome: Outcome }> = ({ outcome }) => {
  if (outcome.kind === 'busy') return null;
  if (outcome.kind === 'refused') return <p className="rounded-xl border border-rose-500/40 p-3 text-rose-100">{outcome.message}</p>;
  return (
    <div className={`rounded-xl border p-3 ${outcome.kind === 'verified' ? 'border-emerald-500/40 text-emerald-100' : 'border-amber-500/40 text-amber-100'}`}>
      <p className="font-bold">{outcome.kind === 'verified' ? 'The vault now shows this farmer as verified.' : 'It may have been sent, but the vault has not confirmed it yet. Refresh the list before you try again.'}</p>
      {outcome.hash && <TxLink hash={outcome.hash} />}
    </div>
  );
};

export const VerificationQueueView: React.FC<QueueViewProps> = (p) => {
  const farmers = p.queue && p.queue !== 'failed' ? p.queue.farmers : [];
  const row = p.selected === null ? undefined : farmers[p.selected];
  const waiting = farmers.filter((f) => f.status === 'waiting').length;
  const ready = Boolean(p.check.approval && !p.check.problem && p.officer && !p.sending && p.outcome?.kind !== 'verified');

  return (
    <div className="min-h-screen bg-[#020617] text-slate-200">
      <div className="mx-auto max-w-5xl space-y-8 px-4 py-8">
        <header className="space-y-4">
          <a href="/" className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-300 hover:text-white"><ArrowLeft size={16} aria-hidden="true" /> Back to TyFi</a>
          <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3 font-bold text-amber-100">Stellar Testnet. Test funds only, no real value.</p>
          <h1 className="text-3xl font-black tracking-tight text-white">Co-op console: farmer verification</h1>
          <p className="max-w-3xl text-slate-300">Farmers must be verified by the co-op before they can buy cover. Anyone can open this page, but only an approval signed by the co-op’s key can verify a farmer.</p>
        </header>

        <section aria-labelledby="queue" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="queue" className="text-xl font-black text-white">Farmers{farmers.length > 0 && ` (${waiting} waiting)`}</h2>
            <button type="button" onClick={p.onReload} className={PLAIN}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
          </div>
          {p.queue === null && <p className="rounded-2xl border border-dashed border-white/15 p-4">Loading… The server can take about a minute to wake up.</p>}
          {p.queue === 'failed' && <p className="flex items-center gap-2 rounded-2xl border border-amber-500/40 p-4 text-amber-100"><AlertTriangle size={16} aria-hidden="true" /> The list could not be read. This does not mean it is empty. Press Refresh to try again.</p>}
          {p.queue !== null && p.queue !== 'failed' && farmers.length === 0 && <p className="rounded-2xl border border-dashed border-white/15 p-4">No farmers are waiting.</p>}
          {p.queue !== null && p.queue !== 'failed' && p.queue.truncated && <p className="text-sm text-amber-100">Only the newest {farmers.length} farmers are listed.</p>}
          <ul className="grid gap-3 lg:grid-cols-2">
            {farmers.map((f, i) => (
              <li key={`${f.wallet}-${i}`} className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-slate-900/60 p-4 ${p.selected === i ? 'border-sky-400' : 'border-white/10'}`}>
                <div className="space-y-1">
                  <p className="font-mono font-bold text-white">{f.wallet}</p>
                  <p className="text-sm text-slate-300">{f.region}{f.requestedAt && ` · ${formatManila(Date.parse(f.requestedAt) / 1000)}`}</p>
                  <FarmerStatus status={f.status} />
                </div>
                {f.status !== 'verified' && <button type="button" onClick={() => p.onSelect(i)} aria-pressed={p.selected === i} disabled={p.sending} className={PLAIN} aria-label={`Verify ${f.wallet}`}>Verify</button>}
              </li>
            ))}
          </ul>
        </section>

        {row && (
          <section aria-labelledby="verify" className="space-y-5 rounded-2xl border border-sky-400/40 p-5">
            <h2 id="verify" className="text-xl font-black text-white">Verify <span className="font-mono">{row.wallet}</span></h2>
            <ol className="list-decimal space-y-4 pl-5">
              <li>Check the farmer’s details, and ask them for their <strong>full</strong> wallet address.</li>
              <li>
                On the computer that holds the co-op key, run this with the full address:
                <code className="mt-2 block break-all rounded-lg bg-slate-950 p-3 text-sm text-sky-100">node scripts/month2/sign_verify_farmer.mjs FULL_ADDRESS</code>
              </li>
              <li>
                <label htmlFor="approval">Paste the approval it prints. Never paste a secret key here.</label>
                <textarea id="approval" value={p.pasted} onChange={(e) => p.onPaste(e.target.value)} rows={5} spellCheck={false} autoComplete="off" disabled={p.sending}
                  className="mt-2 w-full rounded-xl border border-white/20 bg-slate-950 p-3 font-mono text-xs text-white" />
                {p.check.approval && <p className="mt-2">Farmer in this approval: <span className="break-all font-mono font-bold text-white">{p.check.approval.farmer}</span></p>}
                <div aria-live="polite">
                  {p.check.problem && <p className="mt-2 text-amber-100">{p.check.problem}</p>}
                  {p.check.approval && !p.check.problem && <p className="mt-2 text-emerald-200">The signatures match this farmer and the co-op’s signers.</p>}
                </div>
              </li>
              <li>
                Connect any funded testnet wallet to pay the network fee. It does not need to be the co-op’s key.
                <div className="mt-2">{p.officer ? <p className="break-all font-mono text-sm text-white">{p.officer}</p> : <button type="button" onClick={p.onConnect} className={PLAIN}>Connect wallet</button>}</div>
                {p.walletError && <p role="alert" className="mt-2 text-rose-200">{p.walletError}</p>}
              </li>
            </ol>
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={p.onSubmit} disabled={!ready} className={PRIMARY}>
                {p.sending && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}{p.sending ? 'Verifying…' : 'Verify farmer'}
              </button>
              <button type="button" onClick={() => p.onSelect(null)} disabled={p.sending} className={PLAIN}>Close</button>
            </div>
            <div role="status" aria-live="polite">{p.outcome && <Result outcome={p.outcome} />}</div>
          </section>
        )}
      </div>
    </div>
  );
};

// The wallet code is large, so it loads on the first click that needs it.
const wallet = () => import('../lib/stellar');

/** Sends a checked approval from the officer's own wallet. */
async function sendApproval(approval: Approval, officer: string): Promise<string> {
  const [{ executeTrackedTx }, { Contract, TransactionBuilder }] = await Promise.all([wallet(), import('@stellar/stellar-sdk')]);
  return executeTrackedTx({ action: 'verify_farmer', network: 'testnet', walletAddress: officer, contractId: VAULT_ID }, async (server, config) =>
    new TransactionBuilder(await server.getAccount(officer), { fee: '1000000', networkPassphrase: config.passphrase })
      .addOperation(new Contract(VAULT_ID).call('verify_farmer', ...approvalArgs(approval)))
      .setTimeout(300)
      .build());
}

/** Co-op console page (/console). Holds no key: see lib/verifyFarmer.ts. */
export const VerificationQueue: React.FC = () => {
  const [queue, setQueue] = useState<Queue | 'failed' | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [pasted, setPasted] = useState('');
  const [admin, setAdmin] = useState<AdminState | 'failed' | null>(null);
  const [officer, setOfficer] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const read = useCallback(() => void fetchQueue().then(setQueue, () => setQueue('failed')), []);
  useEffect(() => {
    document.title = 'Co-op console · TyFi';
    read();
  }, [read]);
  const reload = () => {
    setQueue(null);
    setSelected(null);
    read();
  };

  const select = (index: number | null) => {
    setSelected(index);
    setPasted('');
    setOutcome(null);
  };
  // The number and the signers can change at any time, so read them for every paste.
  const paste = (value: string) => {
    setPasted(value);
    setOutcome(null);
    setAdmin(null);
    if (value.trim()) readAdmin().then(setAdmin, () => setAdmin('failed'));
  };
  const row = queue && queue !== 'failed' && selected !== null ? queue.farmers[selected] : undefined;
  const check = useMemo(() => checkPasted(pasted, row?.wallet ?? '', admin), [pasted, row, admin]);

  const connect = async () => {
    setWalletError(null);
    try {
      const { address } = await (await wallet()).connectWithKitModal('testnet');
      if (!address.startsWith('G')) throw new Error('Use a standard Stellar wallet such as Freighter.');
      setOfficer(address);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setWalletError(message === 'WALLET_MODAL_CLOSED' ? null : `The wallet could not connect. ${message}`);
    }
  };

  const verify = useMemo(() => createVerifier({
    readAdmin,
    readVerified: readFarmerVerified,
    send: (approval) => sendApproval(approval, officer!),
    isRejection: (e) => (e as { code?: unknown })?.code === -4 || /reject|declin|denied|cancel/i.test(String((e as { message?: unknown })?.message ?? e)),
  }), [officer]);

  const submit = async () => {
    if (!row || !check.approval || check.problem || !officer) return;
    setSending(true);
    setOutcome(null);
    const result = await verify(check.approval, row.wallet);
    if (result.kind === 'busy') return;
    setSending(false);
    setOutcome(result);
    if (result.kind === 'verified') {
      setQueue((q) => (q && q !== 'failed' ? { ...q, farmers: q.farmers.map((f, i) => (i === selected ? { ...f, status: 'verified' } : f)) } : q));
    }
  };

  return <VerificationQueueView {...{ queue, selected, pasted, check, officer, walletError, sending, outcome }} onReload={reload} onSelect={select} onPaste={paste} onConnect={connect} onSubmit={submit} />;
};

export default VerificationQueue;
