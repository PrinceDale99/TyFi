import React, { useEffect, useState } from 'react';
import { Check, UploadCloud, Loader2 } from 'lucide-react';
import type { CloudStatus } from '../lib/cloudProfile';
import { loadPasskeyProfile } from '../lib/passkey/profile';
import { isPasskeyWalletAddress } from '../lib/passkey/session';
import { canSignMessages, loadSavedProfile, type LoadResult, type Network, type SignMessage } from '../lib/savedProfile';

type Problem = Extract<LoadResult, { problem: string }>['problem'];
const MESSAGES: Record<Exclude<Problem, 'none'>, string> = {
  cancelled: 'You did not confirm, so your changes are still only on this device.',
  wrong_wallet: 'That was confirmed by a different account or passkey. Use the one you are signed in with and try again.',
  wallet_not_supported: 'This wallet cannot sign messages, so your profile stays on this device only.',
  expired: 'That took too long. Please try again.',
  too_many: 'Too many tries. Please wait a minute and try again.',
  failed: 'Your changes could not be saved to your account. They are safe on this device. Check your connection and try again.',
};
const button = 'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 font-bold disabled:opacity-60';

interface Props {
  address: string;
  network: Network;
  status: CloudStatus;
  sign: SignMessage;
  onConfirmed: (result: LoadResult) => Promise<void>;
  onRetry: () => void;
  load?: typeof loadSavedProfile;
  loadPasskey?: typeof loadPasskeyProfile;
}

/** Says when changes are only on this device, and lets the owner confirm once so they are saved. */
export const CloudSaveBar: React.FC<Props> = ({ address, network, status, sign, onConfirmed, onRetry, load = loadSavedProfile, loadPasskey = loadPasskeyProfile }) => {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Exclude<Problem, 'none'> | null>(null);
  const [hidden, setHidden] = useState(false);
  const [asked, setAsked] = useState(false); // the owner pressed the button, so tell them when it is done
  const passkey = isPasskeyWalletAddress(address);

  useEffect(() => {
    if (status !== 'saved' || !asked) return;
    const t = setTimeout(() => setAsked(false), 6000);
    return () => clearTimeout(t);
  }, [status, asked]);

  const confirm = async () => {
    setBusy(true);
    setProblem(null);
    const result = passkey ? await loadPasskey(address, network) : await load(address, network, sign);
    // "none" is fine here: there is no saved copy yet, and this makes the first one.
    if ('problem' in result && result.problem !== 'none') setProblem(result.problem);
    else if (!result.session) setProblem('failed');
    else { setAsked(true); await onConfirmed(result); }
    setBusy(false);
  };

  if (asked && status === 'saved') {
    return <p role="status" className="mb-4 flex items-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm font-semibold text-emerald-100"><Check size={16} aria-hidden="true" /> Saved to your account. You can load it on any device with this {passkey ? 'passkey' : 'wallet'}.</p>;
  }
  if (hidden || (status !== 'confirm' && status !== 'failed' && !busy)) return null;

  const supported = (passkey || canSignMessages(address)) && problem !== 'wallet_not_supported';
  const failed = status === 'failed' && !busy;
  return (
    <div data-testid="cloud-save" className="mb-4 space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
      <p className="font-bold text-white">{failed ? 'Not saved to your account yet' : 'Your latest changes are only on this device'}</p>
      {!supported ? <p>{MESSAGES.wallet_not_supported}</p>
        : failed ? <p>{MESSAGES.failed}</p>
          : <p>{passkey ? 'Confirm with your passkey to save them to your account. After that, changes save by themselves for 2 hours.' : 'Sign a short message with your wallet to save them to your account. After that, changes save by themselves for 12 hours.'} It is free and sends no transaction.</p>}
      <div className="flex flex-wrap gap-3">
        {supported && (
          <button type="button" onClick={failed ? onRetry : confirm} disabled={busy} className={`${button} bg-amber-400 text-slate-950 hover:bg-amber-300`}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <UploadCloud size={16} aria-hidden="true" />}
            {busy ? (status === 'saving' ? 'Saving…' : passkey ? 'Waiting for your passkey…' : 'Check your wallet…') : failed ? 'Try again' : 'Save to my account'}
          </button>
        )}
        {!busy && <button type="button" onClick={() => setHidden(true)} className={`${button} border border-white/20 text-white hover:bg-white/10`}>Not now</button>}
      </div>
      <p aria-live="polite" className="font-semibold text-white empty:hidden">{supported && problem && MESSAGES[problem]}</p>
    </div>
  );
};
