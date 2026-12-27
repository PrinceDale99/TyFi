import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { formatXlm, type ShownAmount } from '../lib/claimAmount';

interface Props {
  amount: ShownAmount;
  formatPhp: (xlm: number) => string;
  onClaim: () => void;
}

/** The claim button with the amount it pays, marked when it is only an estimate. */
export const ClaimOffer: React.FC<Props> = ({ amount, formatPhp, onClaim }) => (
  <div className="space-y-1.5 w-full">
    <button
      onClick={onClaim}
      className="w-full py-3 bg-emerald-500 text-white rounded-xl font-bold hover:bg-emerald-400 transition-all shadow-[0_0_20px_rgba(16,185,129,0.3)] flex items-center justify-center gap-2 group cursor-pointer"
    >
      {`Claim ${formatXlm(amount.xlm)} XLM${amount.percent === null ? '' : ` (${amount.percent}% Payout)`}`}
      <ShieldCheck size={18} className="group-hover:scale-110 transition-transform" />
    </button>
    <div className="text-[10px] text-emerald-400/80 text-center font-medium">≈ {formatPhp(amount.xlm)}</div>
    {amount.estimated && (
      <p data-testid="claim-estimate" className="text-[10px] text-amber-300 text-center font-bold">
        Estimate only. The vault sets the final amount.
      </p>
    )}
  </div>
);
