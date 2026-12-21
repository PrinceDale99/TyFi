import { useCallback, useEffect, useState } from 'react';
import { getStormAlert } from '../lib/stellar';
import type { StormAlertInfo } from '../lib/stormLockout';

/** How often the lock-out status is re-read while a screen is open. */
export const STORM_ALERT_POLL_MS = 60_000;

/**
 * The active storm alert for `region`, kept fresh without a page reload: it is
 * re-read every minute while `enabled`, when the tab becomes visible again, and
 * right away when the region changes. So a lock-out raised or lifted by the
 * oracle shows up within about a minute.
 */
export function useStormAlert(region: string | undefined, network: 'testnet' | 'mainnet', enabled: boolean) {
  const [alert, setAlert] = useState<StormAlertInfo | null>(null);
  const [checked, setChecked] = useState(false);

  const refresh = useCallback(async () => {
    if (!region) return;
    setAlert(await getStormAlert(region, network));
    setChecked(true);
  }, [region, network]);

  useEffect(() => {
    if (!enabled || !region) return;
    let cancelled = false;
    const run = async () => {
      const next = await getStormAlert(region, network);
      if (!cancelled) {
        setAlert(next);
        setChecked(true);
      }
    };
    run();
    const timer = window.setInterval(run, STORM_ALERT_POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && run();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [region, network, enabled]);

  return { alert, checked, refresh };
}
