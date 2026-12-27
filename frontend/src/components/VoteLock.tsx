import React from 'react';
import { Loader2, Lock, Unlock } from 'lucide-react';
import { canUnlock, formatShares, formatUnlockTime, ledgerTime, unlockLedgerAfterVote, type VoteLock } from '../lib/voteLock';

interface ConfirmProps {
  support: boolean;
  proposalId: number;
  /** LP shares in the wallet now (stroops): all of them are locked by the vote. */
  walletShares: number;
  lock: VoteLock;
  deadlineLedger: number;
  currentLedger: number;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Shown before every vote, so nobody locks their shares by surprise. */
export const VoteLockConfirm: React.FC<ConfirmProps> = ({ support, proposalId, walletShares, lock, deadlineLedger, currentLedger, onConfirm, onCancel }) => {
  const until = formatUnlockTime(ledgerTime(unlockLedgerAfterVote(lock, deadlineLedger), currentLedger, Date.now()));
  return (
    <div className="bg-slate-900 border border-white/10 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
      <h3 id="vote-lock-title" className="text-xl font-black text-white flex items-center gap-2">
        <Lock size={20} className="text-amber-400" /> Your shares will be locked
      </h3>
      <p className="text-sm text-slate-300">
        You are voting <strong>{support ? 'FOR' : 'AGAINST'}</strong> proposal {proposalId} with{' '}
        <strong>{formatShares(walletShares + lock.shares)} vTYFI</strong>. All of your LP shares are locked in the DAO until about{' '}
        <strong>{until}</strong> (Philippine time).
      </p>
      <ul className="text-xs text-slate-400 list-disc pl-5 space-y-1">
        <li>Until then you cannot withdraw or transfer them. They still earn, and can vote on other proposals.</li>
        <li>After that, press “Get my shares back” on this page. They do not return by themselves.</li>
        <li>You cannot change this vote.</li>
      </ul>
      <div className="flex gap-3">
        <button onClick={onCancel} className="flex-1 py-3 px-3 rounded-xl border border-white/10 text-slate-300 hover:text-white font-black uppercase tracking-wider text-xs">
          Cancel
        </button>
        <button onClick={onConfirm} className="flex-[1.6] py-3 px-3 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-black uppercase tracking-wider text-xs">
          Lock &amp; vote {support ? 'for' : 'against'}
        </button>
      </div>
    </div>
  );
};

interface PanelProps {
  lock: VoteLock;
  currentLedger: number;
  busy: boolean;
  onUnlock: () => void;
}

/** The voter's locked shares and the way to get them back. Nothing when nothing is locked. */
export const LockedSharesPanel: React.FC<PanelProps> = ({ lock, currentLedger, busy, onUnlock }) => {
  if (lock.shares <= 0) return null;
  const ready = canUnlock(lock, currentLedger);
  return (
    <div data-testid="locked-shares" className="glass-panel p-6 border border-amber-500/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        {ready ? <Unlock className="text-emerald-400 shrink-0" /> : <Lock className="text-amber-400 shrink-0" />}
        <div>
          <p className="text-sm font-black text-white">{formatShares(lock.shares)} vTYFI locked for voting</p>
          <p className="text-xs text-slate-400">
            {ready
              ? 'Voting has ended. You can take your shares back now.'
              : `Unlocks about ${formatUnlockTime(ledgerTime(lock.unlockLedger, currentLedger, Date.now()))} (Philippine time), when voting ends.`}
          </p>
        </div>
      </div>
      <button
        onClick={onUnlock}
        disabled={!ready || busy}
        className="px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black uppercase tracking-wider text-xs flex items-center justify-center gap-2"
      >
        {busy && <Loader2 size={16} className="animate-spin" />} Get my shares back
      </button>
    </div>
  );
};

/** For balances elsewhere in the app, which count only shares in the wallet. */
export const LockedStakeNote: React.FC<{ lockedXlm: number }> = ({ lockedXlm }) =>
  lockedXlm > 0 ? (
    <p data-testid="locked-stake-note" className="text-[11px] font-bold text-amber-300 mt-1">
      + {lockedXlm.toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM locked for DAO voting
    </p>
  ) : null;
