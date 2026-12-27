import { useState, useEffect } from 'react';
import { formatXlmValue, isPriceFresh, readPrice } from '../lib/xlmPrice';

export interface CurrencyInfo {
  code: string;
  name: string;
  symbol: string;
  flag: string;
  group: 'majors' | 'asia-pacific';
}

export const CURRENCIES: CurrencyInfo[] = [
  // ── Majors ──────────────────────────────────────────
  { code: 'usd', name: 'US Dollar',           symbol: '$',   flag: '🇺🇸', group: 'majors' },
  { code: 'eur', name: 'Euro',                symbol: '€',   flag: '🇪🇺', group: 'majors' },
  { code: 'gbp', name: 'British Pound',       symbol: '£',   flag: '🇬🇧', group: 'majors' },
  { code: 'jpy', name: 'Japanese Yen',        symbol: '¥',   flag: '🇯🇵', group: 'majors' },
  { code: 'cad', name: 'Canadian Dollar',     symbol: 'CA$', flag: '🇨🇦', group: 'majors' },
  { code: 'aud', name: 'Australian Dollar',   symbol: 'A$',  flag: '🇦🇺', group: 'majors' },
  { code: 'chf', name: 'Swiss Franc',         symbol: 'Fr',  flag: '🇨🇭', group: 'majors' },
  { code: 'cny', name: 'Chinese Yuan',        symbol: '¥',   flag: '🇨🇳', group: 'majors' },
  // ── Asia-Pacific ─────────────────────────────────────
  { code: 'php', name: 'Philippine Peso',     symbol: '₱',   flag: '🇵🇭', group: 'asia-pacific' },
  { code: 'sgd', name: 'Singapore Dollar',    symbol: 'S$',  flag: '🇸🇬', group: 'asia-pacific' },
  { code: 'myr', name: 'Malaysian Ringgit',   symbol: 'RM',  flag: '🇲🇾', group: 'asia-pacific' },
  { code: 'idr', name: 'Indonesian Rupiah',   symbol: 'Rp',  flag: '🇮🇩', group: 'asia-pacific' },
  { code: 'thb', name: 'Thai Baht',           symbol: '฿',   flag: '🇹🇭', group: 'asia-pacific' },
  { code: 'vnd', name: 'Vietnamese Dong',     symbol: '₫',   flag: '🇻🇳', group: 'asia-pacific' },
  { code: 'krw', name: 'South Korean Won',    symbol: '₩',   flag: '🇰🇷', group: 'asia-pacific' },
  { code: 'hkd', name: 'Hong Kong Dollar',    symbol: 'HK$', flag: '🇭🇰', group: 'asia-pacific' },
  { code: 'twd', name: 'Taiwan Dollar',       symbol: 'NT$', flag: '🇹🇼', group: 'asia-pacific' },
  { code: 'inr', name: 'Indian Rupee',        symbol: '₹',   flag: '🇮🇳', group: 'asia-pacific' },
  { code: 'pkr', name: 'Pakistani Rupee',     symbol: '₨',   flag: '🇵🇰', group: 'asia-pacific' },
  { code: 'bdt', name: 'Bangladeshi Taka',    symbol: '৳',   flag: '🇧🇩', group: 'asia-pacific' },
  { code: 'lkr', name: 'Sri Lankan Rupee',    symbol: 'Rs',  flag: '🇱🇰', group: 'asia-pacific' },
  { code: 'npr', name: 'Nepalese Rupee',      symbol: 'Rs',  flag: '🇳🇵', group: 'asia-pacific' },
  { code: 'mmk', name: 'Myanmar Kyat',        symbol: 'K',   flag: '🇲🇲', group: 'asia-pacific' },
  { code: 'khr', name: 'Cambodian Riel',      symbol: '៛',   flag: '🇰🇭', group: 'asia-pacific' },
  { code: 'lak', name: 'Lao Kip',            symbol: '₭',   flag: '🇱🇦', group: 'asia-pacific' },
  { code: 'bnd', name: 'Brunei Dollar',       symbol: 'B$',  flag: '🇧🇳', group: 'asia-pacific' },
  { code: 'mnt', name: 'Mongolian Tögrög',    symbol: '₮',   flag: '🇲🇳', group: 'asia-pacific' },
  { code: 'kzt', name: 'Kazakhstani Tenge',   symbol: '₸',   flag: '🇰🇿', group: 'asia-pacific' },
  { code: 'nzd', name: 'New Zealand Dollar',  symbol: 'NZ$', flag: '🇳🇿', group: 'asia-pacific' },
  { code: 'fjd', name: 'Fijian Dollar',       symbol: 'FJ$', flag: '🇫🇯', group: 'asia-pacific' },
  { code: 'pgk', name: 'Papua New Guinea Kina', symbol: 'K', flag: '🇵🇬', group: 'asia-pacific' },
  { code: 'mvr', name: 'Maldivian Rufiyaa',   symbol: 'Rf',  flag: '🇲🇻', group: 'asia-pacific' },
];

const STORAGE_KEY = 'tyfi_selected_currency';
const RATES_URL = 'https://api.coinbase.com/v2/exchange-rates?currency=XLM';
const POLL_MS = 60_000;

/** Live XLM prices in the user's chosen currency. No price is shown when the source fails. */
export const useXlmRates = () => {
  const [prices, setPrices] = useState<{ rates: Record<string, string>; readAt: number } | null>(null);
  const [selectedCurrency, setSelectedCurrencyState] = useState<string>(
    () => localStorage.getItem(STORAGE_KEY) ?? 'php'
  );

  const setSelectedCurrency = (code: string) => {
    setSelectedCurrencyState(code.toLowerCase());
    localStorage.setItem(STORAGE_KEY, code.toLowerCase());
  };

  useEffect(() => {
    const fetchRates = async () => {
      try {
        const res = await fetch(RATES_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rates = (await res.json())?.data?.rates;
        if (!rates) throw new Error('no prices in the answer');
        setPrices({ rates, readAt: Date.now() });
      } catch {
        // Keep the last prices for a short while, then show none.
        setPrices(last => (last && isPriceFresh(last.readAt) ? last : null));
      }
    };
    fetchRates();
    const interval = setInterval(fetchRates, POLL_MS);
    return () => clearInterval(interval);
  }, []);

  const selectedInfo = CURRENCIES.find(c => c.code === selectedCurrency) ?? CURRENCIES[0];
  const price = readPrice(prices?.rates[selectedInfo.code.toUpperCase()]);
  const format = (xlm: number): string => formatXlmValue(xlm, price, selectedInfo.symbol);

  return { selectedCurrency, setSelectedCurrency, format };
};
