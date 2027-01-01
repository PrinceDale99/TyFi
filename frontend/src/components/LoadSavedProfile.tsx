import React, { useState } from 'react';
import { Loader2, UserCheck } from 'lucide-react';
import { loadPasskeyProfile } from '../lib/passkey/profile';
import { isPasskeyWalletAddress } from '../lib/passkey/session';
import { canSignMessages, keepOnThisDevice, loadSavedProfile, type LoadResult, type Network, type SignMessage } from '../lib/savedProfile';

type Problem = Extract<LoadResult, { problem: string }>['problem'];
const MESSAGES: Record<Problem, string> = {
  none: 'This wallet has no saved profile. If you signed up with another wallet, connect that one. Otherwise, continue below.',
  cancelled: 'You did not confirm, so nothing was loaded.',
  wrong_wallet: 'That was confirmed by a different account or passkey. Use the one you are signed in with and try again.',
  wallet_not_supported: 'This wallet cannot sign messages, so your profile cannot be loaded with it yet. It has not been deleted.',
  expired: 'That took too long. Please try again.',
  too_many: 'Too many tries. Please wait a minute and try again.',
  failed: 'Your profile could not be loaded. Check your connection and try again. It has not been deleted.',
};

interface Props { address: string; network: Network; sign: SignMessage; onLoaded: () => void | Promise<void>; onConfirmed?: (result: LoadResult) => Promise<void>; load?: typeof loadSavedProfile; loadPasskey?: typeof loadPasskeyProfile }

/** Shown while signing up, when this device has no copy of the wallet's profile. */
export const LoadSavedProfile: React.FC<Props> = ({ address, network, sign, onLoaded, onConfirmed, load = loadSavedProfile, loadPasskey = loadPasskeyProfile }) => {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const passkey = isPasskeyWalletAddress(address);
  const supported = passkey || canSignMessages(address);

  const start = async () => {
    setBusy(true);
    setProblem(null);
    const result = passkey ? await loadPasskey(address, network) : await load(address, network, sign);
    // From here on, a profile made or changed in this browser is saved too.
    if (result.session) void onConfirmed?.(result);
    if ('problem' in result) setProblem(result.problem);
    else if (!keepOnThisDevice(address, network, result.profile)) setProblem('none');
    else await onLoaded();
    setBusy(false);
  };

  return (
    <div data-testid="load-saved-profile" className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-left text-sm text-amber-100">
      <p className="font-bold text-white">Already have a TyFi account?</p>
      <p>This device has no copy of your profile. {!supported ? MESSAGES.wallet_not_supported : passkey ? 'Confirm with your passkey to load it. It is free and sends no transaction.' : 'Sign a short message with your wallet to load it. It is free and sends no transaction.'}</p>
      {supported && (
        <button type="button" onClick={start} disabled={busy}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-400 px-5 font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-60">
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <UserCheck size={16} aria-hidden="true" />}
          {busy ? (passkey ? 'Waiting for your passkey…' : 'Check your wallet…') : 'Load my profile'}
        </button>
      )}
      <p aria-live="polite" className="font-semibold text-white empty:hidden">{problem && MESSAGES[problem]}</p>
    </div>
  );
};
