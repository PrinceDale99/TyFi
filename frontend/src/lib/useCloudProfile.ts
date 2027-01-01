import { useCallback, useEffect, useRef, useState } from 'react';
import { createCloudProfile, type CloudStatus } from './cloudProfile';
import type { LoadResult, Network } from './savedProfile';

/**
 * Cloud saving for the connected wallet, or nothing while `address` is null.
 * `readDevice` must read this device's copy into the app without waiting for anything.
 */
export function useCloudProfile(address: string | null, network: Network, readDevice: () => void) {
  const [status, setStatus] = useState<CloudStatus>('idle');
  const read = useRef(readDevice);
  const cloud = useRef<ReturnType<typeof createCloudProfile> | null>(null);
  useEffect(() => { read.current = readDevice; });

  useEffect(() => {
    if (!address) return;
    const mine = createCloudProfile({ address, network, onMerged: () => read.current(), onStatus: setStatus });
    cloud.current = mine;
    void mine.refresh().then(() => mine.changed());

    const online = () => void mine.flush();
    // Another tab changed this wallet's copy. Without this, this tab would later write its old one.
    const otherTab = (e: StorageEvent) => { if (e.key === `typhoon_vault_${network}_${address}` && e.newValue) read.current(); };
    window.addEventListener('online', online);
    window.addEventListener('storage', otherTab);
    return () => {
      mine.stop();
      setStatus('idle');
      cloud.current = null;
      window.removeEventListener('online', online);
      window.removeEventListener('storage', otherTab);
    };
  }, [address, network]);

  return {
    status,
    changed: useCallback(() => cloud.current?.changed(), []),
    retry: useCallback(() => void cloud.current?.flush(), []),
    confirmed: useCallback(async (result: LoadResult) => { await cloud.current?.confirmed(result); }, []),
  };
}
