import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Wheat, Sprout, CloudRainWind, RefreshCw } from 'lucide-react';
import { translateText } from '../services/aiService';
import {
  formatCropPrice, loadCropPrices, loadStormStatus, NO_PRICES, PAGASA_URL, STORM_UNKNOWN,
  type CropPrices, type StormStatus,
} from '../lib/marketFeeds';

const PriceCard = ({ icon, label, price, isLoading }: { icon: React.ReactNode; label: string; price: number | null; isLoading: boolean }) => (
  <div className="bg-white/5 border border-white/5 rounded-xl p-4 flex flex-col justify-center">
    <div className="flex items-center gap-2 text-slate-400 mb-2">
      {icon}
      <span className="text-xs font-bold tracking-widest uppercase">{label}</span>
    </div>
    <div className="flex items-end gap-1">
      {!isLoading && price === null ? (
        <span className="text-xl font-bold text-slate-400">Unavailable</span>
      ) : (
        <>
          <span className="text-3xl font-black text-white">{isLoading ? '--' : formatCropPrice(price)}</span>
          <span className="text-xs text-slate-500 mb-1">/ kg</span>
        </>
      )}
    </div>
  </div>
);

interface MarketPanelProps {
  prices: CropPrices;
  storm: StormStatus;
  /** The bulletin text in the user's language. */
  summary: string;
  isLoading: boolean;
}

export const MarketPanel = ({ prices, storm, summary, isLoading }: MarketPanelProps) => {
  const unknown = !isLoading && storm.status === 'unknown';
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <PriceCard icon={<Wheat size={16} className="text-amber-400" />} label="Rice" price={prices.rice} isLoading={isLoading} />
        <PriceCard icon={<Sprout size={16} className="text-emerald-400" />} label="Corn" price={prices.corn} isLoading={isLoading} />
      </div>

      <div className={`rounded-xl p-4 border ${unknown ? 'bg-amber-500/5 border-amber-500/20' : 'bg-sky-500/5 border-sky-500/20'}`}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className={`text-xs font-bold tracking-widest uppercase ${unknown ? 'text-amber-400' : 'text-sky-400'}`}>PAGASA Bulletin</span>
          {!isLoading && storm.date && (
            <span className="text-[10px] text-slate-500 font-mono">Checked {new Date(storm.date).toLocaleTimeString()}</span>
          )}
        </div>
        <h3 className="text-sm font-bold text-white mb-1">{isLoading ? 'Loading updates...' : storm.title}</h3>
        {!isLoading && (
          <>
            <p className="text-xs text-slate-400 leading-relaxed break-words">{summary}</p>
            <a href={PAGASA_URL} target="_blank" rel="noopener noreferrer" className="inline-block mt-2 text-xs font-bold text-sky-400 hover:text-sky-300">
              Open the PAGASA website
            </a>
          </>
        )}
      </div>
    </div>
  );
};

const MarketWidget = () => {
  const { t, i18n } = useTranslation();
  const [prices, setPrices] = useState<CropPrices>(NO_PRICES);
  const [storm, setStorm] = useState<StormStatus>(STORM_UNKNOWN);
  const [translation, setTranslation] = useState<{ of: string; text: string } | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    const [newPrices, newStorm] = await Promise.all([loadCropPrices(), loadStormStatus()]);
    setPrices(newPrices);
    setStorm(newStorm);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, [fetchData]);

  useEffect(() => {
    let current = true;
    setTranslation(null);
    translateText(storm.summary, i18n.language).then(text => {
      if (current) setTranslation({ of: storm.summary, text });
    });
    return () => { current = false; };
  }, [i18n.language, storm.summary]);

  return (
    <div className="bg-gradient-to-br from-slate-900 to-slate-950 border border-white/5 rounded-3xl p-6 shadow-2xl relative overflow-hidden flex flex-col justify-between h-full group">
      {/* Background glow effect */}
      <div className="absolute top-0 right-0 -mr-16 -mt-16 w-64 h-64 bg-sky-500/10 rounded-full blur-3xl opacity-50 group-hover:opacity-70 transition-opacity duration-1000" />
      
      <div className="relative z-10 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-black text-white tracking-tight flex items-center gap-2">
              <CloudRainWind className="text-sky-400" size={24} />
              {t('widgets.agriMarketPulse', 'Agri-Market Pulse')}
            </h2>
            <p className="text-xs text-slate-400 mt-1">{t('widgets.liveDaPrices', 'Live DA Prices & PAGASA Updates')}</p>
          </div>
          <button 
            onClick={fetchData} 
            disabled={isLoading}
            className="p-2 bg-white/5 hover:bg-white/10 rounded-full transition-colors border border-white/5 disabled:opacity-50"
            title="Refresh Data"
          >
            <RefreshCw size={16} className={`text-slate-300 ${isLoading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>

        <MarketPanel
          prices={prices}
          storm={storm}
          summary={translation?.of === storm.summary ? translation.text : storm.summary}
          isLoading={isLoading}
        />
      </div>

      <div className="relative z-10 flex items-center justify-between mt-6 pt-4 border-t border-white/5">
        <span className="text-[10px] text-slate-500">Sources: DA Price Monitoring & PAGASA</span>
        <span className="text-[10px] text-slate-500">Checked every 15 minutes</span>
      </div>
    </div>
  );
};

export default MarketWidget;
