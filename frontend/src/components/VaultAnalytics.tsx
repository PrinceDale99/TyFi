import React, { useEffect, useRef, useState } from 'react';
import { createChart, ColorType, CandlestickSeries } from 'lightweight-charts';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { TrendingUp, Activity, BarChart2, Shield } from 'lucide-react';
import { formatVaultXlm, reserveRatioText, UNAVAILABLE } from '../lib/vaultNumbers';

interface VaultAnalyticsProps {
  /** Amounts read from the vault, in XLM. Null when they could not be read. */
  pool: number | null;
  subsidy: number | null;
  coverage: number | null;
}

/** What the vault holds and owes right now. */
export const PoolFigures: React.FC<VaultAnalyticsProps> = ({ pool, subsidy, coverage }) => (
  <div className="lg:col-span-2 glass-panel border-white/5">
    <div className="flex items-center gap-3 mb-6">
      <div className="p-2 bg-sky-500/10 text-sky-400 rounded-lg">
        <Activity size={20} />
      </div>
      <div>
        <h3 className="font-black text-white uppercase tracking-wider text-sm">Vault Right Now</h3>
        <p className="text-[10px] text-slate-400 font-medium">Read from the vault contract</p>
      </div>
    </div>
    <dl className="divide-y divide-white/5">
      {[
        ['Reinsurance pool', formatVaultXlm(pool), 'Money from liquidity providers that pays claims'],
        ['Subsidy pool', formatVaultXlm(subsidy), 'Donated money that helps pay premiums'],
        ['Active cover', formatVaultXlm(coverage), 'The most the vault could owe on active policies'],
        ['Reserve ratio', reserveRatioText(pool, coverage), 'Reinsurance pool divided by active cover'],
      ].map(([label, value, note]) => (
        <div key={label} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <dt>
            <span className="text-sm font-bold text-slate-300">{label}</span>
            <span className="block text-[11px] text-slate-500">{note}</span>
          </dt>
          <dd className="text-lg font-black text-white">{value}</dd>
        </div>
      ))}
    </dl>
    <p className="text-[11px] text-slate-500 mt-3">TyFi does not store past values yet, so there is no history chart.</p>
  </div>
);

export const VaultAnalytics: React.FC<VaultAnalyticsProps> = ({ pool, subsidy, coverage }) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candlestickSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  
  const [isLoading, setIsLoading] = useState(true);
  /** Null when Binance could not be read. */
  const [market, setMarket] = useState<{ price: number; change: number } | null>(null);

  useEffect(() => {
    if (!chartContainerRef.current) return;

    // Initialize Lightweight Chart
    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.05)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.05)' },
      },
      width: chartContainerRef.current.clientWidth,
      // Shorter on phones, so the chart is not a full-screen wall to scroll past.
      height: window.innerWidth < 640 ? 280 : 400,
      // Let the page own vertical scrolling: wheel and vertical swipes over the chart
      // used to be swallowed by it, trapping the scroll on phones and trackpads.
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: 'rgba(255, 255, 255, 0.1)',
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.1)',
      },
      crosshair: {
        mode: 1, // Magnet mode
        vertLine: { color: 'rgba(255, 255, 255, 0.2)', width: 1, style: 3 },
        horzLine: { color: 'rgba(255, 255, 255, 0.2)', width: 1, style: 3 },
      }
    });

    const candlestickSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
    });

    chartRef.current = chart;
    candlestickSeriesRef.current = candlestickSeries;

    // Fetch Binance XLM/USDT 4h data
    const fetchMarketData = async () => {
      try {
        setIsLoading(true);
        const res = await fetch('https://api.binance.com/api/v3/klines?symbol=XLMUSDT&interval=4h&limit=150');
        if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
        const data = await res.json();
        
        const formattedData = data.map((d: any) => ({
          time: d[0] / 1000,
          open: parseFloat(d[1]),
          high: parseFloat(d[2]),
          low: parseFloat(d[3]),
          close: parseFloat(d[4]),
        }));

        candlestickSeries.setData(formattedData);

        // Calculate 24h stats
        if (formattedData.length >= 7) { // 6 * 4h = 24h
          const current = formattedData[formattedData.length - 1].close;
          const prev24h = formattedData[formattedData.length - 7].open;
          setMarket({ price: current, change: ((current - prev24h) / prev24h) * 100 });
        }
      } catch (err) {
        console.warn('XLM market data unavailable:', err);
      } finally {
        setIsLoading(false);
      }
    };

    fetchMarketData();

    // Handle resize
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: chartContainerRef.current.clientWidth });
      }
    };

    window.addEventListener('resize', handleResize);
    
    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
    };
  }, []);

  return (
    <div className="space-y-6">
      {/* Top Row: Candlestick Chart */}
      <div className="glass-panel relative overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-500 delay-200 border-white/5">
        <div className="absolute top-0 right-0 w-64 h-64 rounded-full bg-emerald-500/5 blur-3xl pointer-events-none" />
        
        <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-500/10 text-emerald-400 rounded-lg">
              <BarChart2 size={24} />
            </div>
            <div>
              <h3 className="font-black text-white uppercase tracking-wider">XLM Market Action</h3>
              <p className="text-xs text-slate-400 font-medium">Stellar Lumens / TetherUS (Binance 4H)</p>
            </div>
          </div>
          
          <div className="flex items-center gap-6 bg-white/5 px-4 py-2 rounded-xl border border-white/5">
            <div>
              <div className="text-[10px] text-slate-400 uppercase font-bold mb-1">Current Price</div>
              <div className="text-xl font-black text-white">{market ? `$${market.price.toFixed(4)}` : isLoading ? '…' : UNAVAILABLE}</div>
            </div>
            <div className="w-px h-8 bg-white/10" />
            <div>
              <div className="text-[10px] text-slate-400 uppercase font-bold mb-1">24h Change</div>
              {market ? (
                <div className={`text-sm font-black ${market.change >= 0 ? 'text-emerald-400' : 'text-rose-400'} flex items-center gap-1`}>
                  {market.change >= 0 ? '+' : ''}{market.change.toFixed(2)}%
                  <TrendingUp size={14} className={market.change < 0 ? 'rotate-180' : ''} />
                </div>
              ) : (
                <div className="text-sm font-black text-slate-400">{isLoading ? '…' : UNAVAILABLE}</div>
              )}
            </div>
          </div>
        </div>

        {/* Lightweight Chart Container */}
        <div className="w-full relative h-[400px] border border-white/5 rounded-xl bg-black/20">
          {isLoading && (
            <div className="absolute inset-0 flex items-center justify-center z-10 bg-slate-950/50 backdrop-blur-sm">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-500" />
            </div>
          )}
          {!isLoading && !market && (
            <div className="absolute inset-0 flex items-center justify-center z-10 text-center px-6">
              <p className="text-sm font-bold text-slate-400">XLM market data is unavailable right now.</p>
            </div>
          )}
          <div ref={chartContainerRef} className="w-full h-full" />
        </div>
      </div>

      {/* Bottom Row: Split Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500 delay-300">
        
        <PoolFigures pool={pool} subsidy={subsidy} coverage={coverage} />

        {/* Security / Audit Quick Panel */}
        <div className="glass-panel border-white/5 flex flex-col">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2 bg-rose-500/10 text-rose-400 rounded-lg">
              <Shield size={20} />
            </div>
            <h3 className="font-black text-white uppercase tracking-wider text-sm">How It Is Protected</h3>
          </div>
          
          <div className="flex-1 space-y-4">
            {[
              ['Contract code', 'The source code is public on GitHub.'],
              ['Weather reports', 'A payout needs a wind reading from the oracles registered in the vault.'],
              ['Payout hold', 'An approved payout waits before it can be claimed. Guardians can cancel it during that time.'],
              ['Admin key', 'An admin key can upgrade the vault and change its settings.'],
            ].map(([title, text]) => (
              <div key={title} className="p-3 bg-white/5 rounded-lg border border-white/5">
                <span className="text-xs font-bold text-slate-300">{title}</span>
                <p className="text-[11px] text-slate-500 mt-1">{text}</p>
              </div>
            ))}
          </div>
        </div>

      </div>
    </div>
  );
};

export default VaultAnalytics;
