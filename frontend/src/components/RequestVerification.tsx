import React, { useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { requestVerification, type RequestResult } from '../lib/verificationQueue';

const MESSAGES: Record<RequestResult, string> = {
  saved: 'Your request was sent. The co-op will check your details. Send them your full wallet address, shown below, so they can verify you.',
  already_requested: 'You are already in the queue. Send the co-op your full wallet address, shown below, so they can verify you.',
  already_verified: 'The co-op has already verified you. Try paying again.',
  queue_full: 'The queue is full right now. Please contact your co-op directly.',
  too_many: 'Too many requests were sent from your connection. Please try again in an hour.',
  failed: 'Your request could not be sent. Check your connection and try again.',
};

/** Shown after the vault refuses cover because the farmer is not verified (error 4). */
export const RequestVerification: React.FC<{ address: string; region: string; request?: typeof requestVerification }> = ({ address, region, request = requestVerification }) => {
  const [result, setResult] = useState<RequestResult | 'sending' | null>(null);
  const done = result === 'saved' || result === 'already_requested' || result === 'already_verified';

  const send = async () => {
    if (result === 'sending') return;
    setResult('sending');
    setResult(await request(address, region));
  };

  return (
    <div role="alert" data-testid="request-verification" className="mb-4 space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
      <p className="font-bold text-white">You are not insured yet. The co-op must verify you first.</p>
      <p>The vault refused the payment, so nothing was paid for this cover. The request shares only your wallet address, region and the date.</p>
      {!done && (
        <button type="button" onClick={send} disabled={result === 'sending'}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-400 px-5 font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-60">
          {result === 'sending' ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={16} aria-hidden="true" />}
          {result === 'sending' ? 'Sending…' : 'Request verification'}
        </button>
      )}
      <div aria-live="polite">
        {result && result !== 'sending' && <p className="font-semibold text-white">{MESSAGES[result]}</p>}
        {(result === 'saved' || result === 'already_requested') && <p className="mt-2 break-all rounded-lg bg-slate-950/60 p-2 font-mono text-xs text-white">{address}</p>}
      </div>
    </div>
  );
};
