import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { getPolicyActiveFrom } from '../lib/stellar';
import { coverageStartLine } from '../lib/stormLockout';

interface CoverageStartsProps {
  walletAddress: string;
  farmId: string;
  network: 'testnet' | 'mainnet';
  season?: string;
}

/**
 * "Coverage starts <date>" for an on-chain policy, in Philippine time. Renders
 * nothing for policies bought before the waiting period existed (no start time
 * on-chain), for demo wallets, or when the vault cannot be read.
 */
export const CoverageStarts: React.FC<CoverageStartsProps> = ({ walletAddress, farmId, network, season }) => {
  const [activeFrom, setActiveFrom] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!walletAddress || walletAddress.startsWith('DEMO_') || !farmId) return;
    let cancelled = false;
    getPolicyActiveFrom(walletAddress, farmId, season, network).then(v => {
      if (!cancelled) setActiveFrom(v);
    });
    return () => {
      cancelled = true;
    };
  }, [walletAddress, farmId, season, network]);

  // Flip "starts" to "active since" without a reload.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const line = coverageStartLine(activeFrom, now);
  if (!line) return null;
  return (
    <p data-testid="coverage-starts" className="mb-2 flex items-center gap-1.5 text-[10px] font-bold text-sky-300">
      <Clock size={12} className="shrink-0" />
      <span className="min-w-0 break-words">{line}</span>
    </p>
  );
};
