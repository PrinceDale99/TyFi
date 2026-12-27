import React, { useEffect, useRef, useState } from 'react';
import { Clock, ShieldAlert } from 'lucide-react';
import { formatCountdown, heldMessage, HOLD_CANCELLED_MESSAGE, type ConsensusHoldInfo } from '../lib/payoutHold';

/** Re-read the vault this often during the window, so a guardian cancel shows up. */
const POLL_MS = 30_000;
/** Once the countdown ends, ask more often: the ledger clock can trail the device's by a few seconds. */
const ELAPSED_POLL_MS = 5_000;

interface Props {
  hold: ConsensusHoldInfo;
  /** Re-reads the vault; the parent swaps this notice for the claim button once claimable. */
  onRefresh: () => void;
}

/** Shown in place of the claim button while a payout is held or after it was cancelled. */
export const PayoutHoldNotice: React.FC<Props> = ({ hold, onRefresh }) => {
  const [now, setNow] = useState(() => Date.now());
  const refresh = useRef(onRefresh);
  useEffect(() => { refresh.current = onRefresh; }, [onRefresh]);

  const countdown = formatCountdown(hold.releaseAt, now);
  const elapsed = countdown === null;

  useEffect(() => {
    if (hold.cancelled || elapsed) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, [hold.cancelled, elapsed]);

  useEffect(() => {
    // A cancelled report can be replaced by a new one, so keep checking slowly.
    const fast = elapsed && !hold.cancelled;
    if (fast) refresh.current();
    const poll = window.setInterval(() => refresh.current(), fast ? ELAPSED_POLL_MS : POLL_MS);
    return () => window.clearInterval(poll);
  }, [hold.cancelled, elapsed]);

  if (hold.cancelled) {
    return (
      <div data-testid="payout-cancelled" className="w-full py-3 px-4 bg-rose-500/10 rounded-xl flex items-center justify-center gap-2 border border-rose-500/30">
        <ShieldAlert size={16} className="text-rose-400 shrink-0" />
        <span className="text-xs font-bold text-rose-200">{HOLD_CANCELLED_MESSAGE}</span>
      </div>
    );
  }
  return (
    <div data-testid="payout-held" className="w-full py-3 px-4 bg-amber-500/10 rounded-xl border border-amber-500/30 text-center">
      <div className="flex items-center justify-center gap-2">
        <Clock size={16} className="text-amber-400 shrink-0" />
        <span className="text-xs font-bold text-amber-200">{heldMessage(hold.releaseAt)}</span>
      </div>
      <div className="mt-1 text-sm font-mono font-black text-white">{countdown ?? 'Opening…'}</div>
    </div>
  );
};
