import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle, ArrowLeft, Ban, CheckCircle2, HelpCircle, Clock, CloudLightning, ExternalLink, History, Hourglass, Unlock, RefreshCw, UserCheck, UserX, type LucideIcon,
} from 'lucide-react';
import savedRecords from '../data/transparency-seed.json';
import type { ChainEvent } from '../lib/chainEventDecode';
import { formatCountdown } from '../lib/payoutHold';
import { formatManila } from '../lib/stormLockout';
import {
  FAILED, activeAlerts, fetchBackendEvents, fetchRecentEvents, followTimeline, formatStroops, holdEntries, holdsToRead, isMonth1, isTeamTest,
  pastAlerts, readAlerts, readDisputeWindow, readHolds, regionName, regionsToCheck, shortAddress, txUrl, vaultUrl, VAULT_ID,
  type AlertReads, type HoldEntry, type HoldReads, type PastAlert, type Read, type SavedRecords, type Timeline,
} from '../lib/transparency';

const LANGUAGES = [['en', 'English'], ['tl', 'Tagalog'], ['ceb', 'Cebuano'], ['war', 'Waray']] as const;
const LIVE_REFRESH_MS = 120_000;
/** After a countdown ends, ask the vault this often until it answers. */
const RECHECK_MS = 5_000;

const manila = (iso: string) => formatManila(Date.parse(iso) / 1000);

type Tone = 'good' | 'wait' | 'stop' | 'plain';
const TONES: Record<Tone, string> = {
  good: 'border-emerald-500/40 text-emerald-200',
  wait: 'border-amber-500/40 text-amber-200',
  stop: 'border-rose-500/40 text-rose-200',
  plain: 'border-slate-500/50 text-slate-200',
};

/** Always an icon and words, never colour alone. */
const Status: React.FC<{ icon: LucideIcon; tone: Tone; children: React.ReactNode }> = ({ icon: Icon, tone, children }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-lg border bg-white/5 px-2.5 py-1 text-sm font-bold ${TONES[tone]}`}>
    <Icon size={15} aria-hidden="true" className="shrink-0" /> {children}
  </span>
);

const Tag: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="rounded-md border border-slate-600 px-2 py-0.5 text-xs text-slate-300">{children}</span>
);

const OutLink: React.FC<{ href: string; children: React.ReactNode; hash?: string }> = ({ href, children, hash }) => {
  const { t } = useTranslation();
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      className="inline-flex min-h-[44px] items-center gap-1.5 break-words text-sm font-semibold text-sky-300 underline underline-offset-4 hover:text-sky-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">
      <ExternalLink size={14} aria-hidden="true" className="shrink-0" />
      <span>{children}{hash && <span className="font-mono"> {hash.slice(0, 8)}…</span>}<span className="sr-only"> ({t('transparency.newTab')})</span></span>
    </a>
  );
};

const Entry: React.FC<{ event: ChainEvent | null; sentence: string; status?: React.ReactNode; endedBy?: ChainEvent | null; children?: React.ReactNode }> = ({ event, sentence, status, endedBy, children }) => {
  const { t } = useTranslation();
  return (
    <li className="space-y-2 rounded-2xl border border-white/10 bg-slate-900/60 p-4">
      <p className="break-words font-semibold text-white">{sentence}</p>
      {status && <div>{status}</div>}
      {children}
      {event && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-300">
            <time dateTime={event.at}>{manila(event.at)}</time>
            {isMonth1(event) && <Tag>{t('transparency.month1')}</Tag>}
            {isTeamTest(event) && <Tag>{t('transparency.teamTest')}</Tag>}
            {event.source !== 'rpc' && <Tag>{t('transparency.savedRecord')}</Tag>}
          </div>
          <div className="flex flex-wrap gap-x-6">
            <OutLink href={txUrl(event.txHash)} hash={event.txHash}>{t('transparency.txLink')}</OutLink>
            {endedBy && <OutLink href={txUrl(endedBy.txHash)} hash={endedBy.txHash}>{t('transparency.endTxLink')}</OutLink>}
          </div>
        </>
      )}
    </li>
  );
};

const Section: React.FC<{ id: string; title: string; about?: string; children: React.ReactNode }> = ({ id, title, about, children }) => (
  <section aria-labelledby={id} className="space-y-3">
    <h2 id={id} className="text-xl font-black text-white">{title}</h2>
    {about && <p className="max-w-3xl text-sm text-slate-300">{about}</p>}
    {children}
  </section>
);

const List: React.FC<{ children: React.ReactNode }> = ({ children }) => <ul className="grid gap-3 lg:grid-cols-2">{children}</ul>;
const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="rounded-2xl border border-dashed border-white/15 p-4 text-slate-300">{children}</p>;

const Unavailable: React.FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-amber-500/40 p-4">
      <Status icon={AlertTriangle} tone="wait">{t('transparency.unavailable')}</Status>
      <button type="button" onClick={onRetry} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/20 px-4 font-bold text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-sky-300">
        <RefreshCw size={15} aria-hidden="true" /> {t('transparency.retry')}
      </button>
    </div>
  );
};

const HOLD_LOOK: Record<HoldEntry['status'], [LucideIcon, Tone]> = {
  held: [Hourglass, 'wait'], open: [Unlock, 'good'], released: [CheckCircle2, 'good'], cancelled: [Ban, 'stop'],
  replaced: [History, 'plain'], checking: [Clock, 'plain'], unavailable: [HelpCircle, 'wait'],
};
const ALERT_LOOK: Record<PastAlert['outcome'], [LucideIcon, Tone]> = {
  cleared: [CheckCircle2, 'good'], replaced: [History, 'plain'], expired: [Clock, 'plain'], ended: [CheckCircle2, 'plain'], unknown: [HelpCircle, 'wait'],
};

export interface TransparencyViewProps {
  timeline: Timeline;
  /** Null while being read for the first time. */
  alerts: AlertReads | null;
  holds: HoldReads;
  disputeWindow: Read<number> | null;
  nowMs: number;
  onRetry: () => void;
}

/** The page for one set of readings. Has no data access of its own, so tests can render every state. */
export const TransparencyView: React.FC<TransparencyViewProps> = ({ timeline, alerts, holds, disputeWindow, nowMs, onRetry }) => {
  const { t, i18n } = useTranslation();
  const { events, backend, failed } = timeline;

  const duration = (secs: number) => {
    const [unit, size] = ([['days', 86_400], ['hours', 3_600], ['minutes', 60], ['seconds', 1]] as const).find(([, s]) => secs >= s && secs % s === 0)!;
    return t(`transparency.duration.${unit}`, { n: secs / size });
  };
  const place = (e: ChainEvent) => ({ storm: e.typhoonId, region: regionName(e.region ?? '') });
  /** What a list shows while there is nothing to list: loading, failed or empty. */
  const instead = (empty: string) => (failed ? <Unavailable onRetry={onRetry} /> : events ? <Note>{empty}</Note> : <Note>{t('transparency.loading')}</Note>);
  const ofType = (type: ChainEvent['type']) => (events ?? []).filter((e) => e.type === type);

  const active = alerts ? activeAlerts(events ?? [], alerts, nowMs) : [];
  const past = pastAlerts(events ?? [], alerts ?? {}, nowMs);
  const unread = alerts ? Object.keys(alerts).filter((r) => alerts[r] === FAILED) : [];
  const allHolds = holdEntries(events ?? [], holds, nowMs);
  const current = allHolds.filter((h) => h.status === 'held' || h.status === 'checking');
  const finished = allHolds.filter((h) => !current.includes(h));
  const verifications = ofType('farmer_verified');
  const cancels = ofType('hold_cancelled');
  const claims = ofType('payout_claimed');

  const holdRow = (h: HoldEntry) => {
    const [icon, tone] = HOLD_LOOK[h.status];
    const left = h.status === 'held' ? formatCountdown(h.releaseAt, nowMs) : null;
    return (
      <Entry key={h.event.id} event={h.event} endedBy={h.endedBy} sentence={t('transparency.holds.entry', place(h.event))}
        status={<Status icon={icon} tone={tone}>{t(`transparency.holds.status.${h.status}`)}</Status>}>
        <div className="space-y-1 text-sm text-slate-200">
          {h.damagePercent !== null && <p>{t('transparency.damage', { percent: h.damagePercent })}</p>}
          {h.status !== 'cancelled' && h.status !== 'replaced' && <p>{t(h.releaseAt * 1000 <= nowMs ? 'transparency.holds.releasePast' : 'transparency.holds.release', { time: formatManila(h.releaseAt) })}</p>}
          {left && <p role="timer" className="text-lg font-black text-amber-200">{t('transparency.holds.countdown', { time: left })}</p>}
        </div>
      </Entry>
    );
  };

  const message =
    timeline.savedUntil ? t(timeline.recentRead ? 'transparency.savedFile' : 'transparency.savedFileOnly', { time: manila(timeline.savedUntil) })
      : backend === 'slow' && events ? t('transparency.slow')
      : backend === 'down' && events ? t(timeline.stored ? 'transparency.stale' : 'transparency.down')
        : backend === 'ok' && timeline.savedRecordsOnly ? t('transparency.savedOnly')
          : !events && !failed ? t('transparency.loading') : '';

  return (
    <div className="min-h-screen bg-[#020617] text-slate-200">
      <div className="mx-auto max-w-5xl space-y-10 px-4 py-8">
        <header className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <a href="/" className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-300 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-300">
              <ArrowLeft size={16} aria-hidden="true" /> {t('transparency.back')}
            </a>
            <label className="flex items-center gap-2 text-sm text-slate-300">
              {t('transparency.language')}
              <select value={i18n.language} onChange={(e) => i18n.changeLanguage(e.target.value)} className="min-h-[44px] rounded-xl border border-white/20 bg-slate-900 px-3 text-white">
                {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select>
            </label>
          </div>
          <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-3 font-bold text-amber-100">{t('transparency.testnet')}</p>
          <h1 className="text-3xl font-black tracking-tight text-white md:text-4xl">{t('transparency.title')}</h1>
          <p className="max-w-3xl text-slate-300">{t('transparency.intro')}</p>
          <p className="max-w-3xl text-sm text-slate-300">{t('transparency.testNote')}</p>
          <div className="space-y-1 text-sm text-slate-300">
            <p>{t('transparency.lastUpdated', { time: timeline.lastUpdatedAt ? manila(timeline.lastUpdatedAt) : failed ? t('transparency.unavailable') : t('transparency.loading') })}</p>
            <p className="break-all">{t('transparency.vault')}: <OutLink href={vaultUrl}><span className="break-all font-mono">{VAULT_ID}</span></OutLink></p>
            <p className="max-w-3xl">{t('transparency.savedNote')}</p>
          </div>
          <div role="status" aria-live="polite">
            {message && <p className="rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-3 text-sm text-sky-100">{message}</p>}
          </div>
          {timeline.gaps.map((g) => (
            <p key={g.fromLedger} className="rounded-xl border border-amber-500/40 px-4 py-3 text-sm text-amber-100">{t(timeline.savedUntil ? 'transparency.gapWaiting' : 'transparency.gap', { from: g.fromLedger, to: g.toLedger })}</p>
          ))}
          {timeline.truncated && events && <p className="text-sm text-amber-100">{t('transparency.truncated', { count: events.length })}</p>}
        </header>

        <main className="space-y-12">
          <Section id="alerts" title={t('transparency.alerts.title')} about={`${t('transparency.alerts.about')} ${t('transparency.alertSource')}`}>
            {active.length > 0 && (
              <List>
                {active.map(({ region, alert, event }) => (
                  <Entry key={region} event={event} sentence={t('transparency.alerts.active', { region: regionName(region), storm: alert.typhoonId, time: formatManila(alert.expiresAt) })}
                    status={<Status icon={CloudLightning} tone="stop">{t('transparency.alerts.status.active')}</Status>}>
                    {!event && <p className="text-sm text-slate-300">{t('transparency.alerts.noTx')}</p>}
                  </Entry>
                ))}
              </List>
            )}
            {!alerts && <Note>{t('transparency.loading')}</Note>}
            {alerts && active.length === 0 && unread.length === 0 && (
              <Note>{t('transparency.alerts.empty')}. {t('transparency.alerts.checked', { count: Object.keys(alerts).length })}</Note>
            )}
            {unread.length > 0 && (
              <>
                <p className="text-sm text-amber-100">{t('transparency.alerts.someFailed', { regions: unread.map(regionName).join(', ') })}</p>
                <Unavailable onRetry={onRetry} />
              </>
            )}
            {past.length > 0 && (
              <>
                <h3 className="pt-2 font-bold text-slate-200">{t('transparency.earlier')}</h3>
                <List>
                  {past.map(({ event, outcome, endedBy }) => {
                    const [icon, tone] = ALERT_LOOK[outcome];
                    const time = endedBy ? manila(endedBy.at) : formatManila(event.data.expiresAt!);
                    return (
                      <Entry key={event.id} event={event} endedBy={endedBy} sentence={t('transparency.alerts.past', place(event))}
                        status={!alerts && outcome === 'unknown' ? t('transparency.loading') : <Status icon={icon} tone={tone}>{t(`transparency.alerts.status.${outcome}`, { time })}</Status>} />
                    );
                  })}
                </List>
              </>
            )}
          </Section>

          <Section id="holds" title={t('transparency.holds.title')} about={t('transparency.holds.about')}>
            <p className="text-sm text-slate-200">
              {t('transparency.holds.window', { duration: disputeWindow === null ? t('transparency.loading') : disputeWindow === FAILED ? t('transparency.unavailable') : duration(disputeWindow) })}
            </p>
            <h3 className="font-bold text-slate-200">{t('transparency.now')}</h3>
            {current.length > 0 ? <List>{current.map(holdRow)}</List> : instead(t('transparency.holds.empty'))}
            {finished.length > 0 && (
              <>
                <h3 className="pt-2 font-bold text-slate-200">{t('transparency.earlier')}</h3>
                <List>{finished.map(holdRow)}</List>
              </>
            )}
          </Section>

          <Section id="cancellations" title={t('transparency.cancels.title')}>
            {cancels.length > 0
              ? <List>{cancels.map((e) => <Entry key={e.id} event={e} sentence={t('transparency.cancels.entry', place(e))} status={<Status icon={Ban} tone="stop">{t('transparency.holds.status.cancelled')}</Status>} />)}</List>
              : instead(t('transparency.cancels.empty'))}
          </Section>

          <Section id="verifications" title={t('transparency.verifications.title')} about={t('transparency.verifications.about')}>
            {verifications.length > 0
              ? (
                <List>
                  {verifications.map((e) => (
                    <Entry key={e.id} event={e} sentence={t(e.data.isVerified ? 'transparency.verifications.entry' : 'transparency.verifications.removed', { farmer: shortAddress(e.data.farmer!) })}
                      status={e.data.isVerified
                        ? <Status icon={UserCheck} tone="good">{t('transparency.verifications.verified')}</Status>
                        : <Status icon={UserX} tone="stop">{t('transparency.verifications.unverified')}</Status>} />
                  ))}
                </List>
              )
              : instead(t('transparency.verifications.empty'))}
          </Section>

          <Section id="claims" title={t('transparency.claims.title')}>
            {claims.length > 0
              ? (
                <List>
                  {claims.map((e) => (
                    <Entry key={e.id} event={e} sentence={t('transparency.claims.entry', { farmer: shortAddress(e.data.farmer!), storm: e.typhoonId, farm: e.data.farmId })}>
                      <p className="text-lg font-black text-emerald-200">{t('transparency.claims.amount', { amount: formatStroops(e.data.amountStroops!) })}</p>
                      <p className="text-sm text-slate-200">{t('transparency.damage', { percent: e.data.damagePercent })}</p>
                    </Entry>
                  ))}
                </List>
              )
              : instead(t('transparency.claims.empty'))}
          </Section>
        </main>
      </div>
    </div>
  );
};

const START: Timeline = { events: null, stored: false, backend: 'loading', failed: false, savedRecordsOnly: false, truncated: false, lastUpdatedAt: null, gaps: [], savedUntil: null, recentRead: false };

/** Public page (/transparency): opens without a wallet and cannot sign or send anything. */
export const TransparencyPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [timeline, setTimeline] = useState<Timeline>(START);
  const [alerts, setAlerts] = useState<AlertReads | null>(null);
  const [holds, setHolds] = useState<HoldReads>({});
  const [disputeWindow, setDisputeWindow] = useState<Read<number> | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    document.documentElement.lang = i18n.language;
    document.title = `${t('transparency.title')} · TyFi`;
  }, [i18n.language, t]);

  useEffect(() => {
    const stop = new AbortController();
    void followTimeline({ backend: fetchBackendEvents, recent: fetchRecentEvents, saved: savedRecords as SavedRecords }, setTimeline, stop.signal);
    return () => stop.abort();
  }, [attempt]);

  const events = useMemo(() => timeline.events ?? [], [timeline.events]);
  const regions = regionsToCheck(events).join('|');
  useEffect(() => {
    let current = true;
    const read = () => {
      void readAlerts(regions.split('|')).then((r) => current && setAlerts(r));
      void readDisputeWindow().then((w) => current && setDisputeWindow(w));
    };
    read();
    const id = setInterval(read, LIVE_REFRESH_MS);
    return () => { current = false; clearInterval(id); };
  }, [regions, attempt]);

  // Ask the vault about each hold that is not finished: at once, then again when
  // its countdown ends, and every few minutes in between (it can be cancelled).
  const pending = holdsToRead(events, holds, nowMs).join(',');
  const waiting = holdEntries(events, holds, nowMs).some((h) => h.status === 'checking');
  useEffect(() => {
    if (!pending) return;
    let current = true;
    const read = () => void readHolds(pending.split(',')).then((r) => current && setHolds((old) => ({ ...old, ...r })));
    read();
    const id = setInterval(read, waiting ? RECHECK_MS : LIVE_REFRESH_MS / 4);
    return () => { current = false; clearInterval(id); };
  }, [pending, waiting, attempt]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), pending ? 1_000 : 30_000);
    return () => clearInterval(id);
  }, [pending]);

  return <TransparencyView timeline={timeline} alerts={alerts} holds={holds} disputeWindow={disputeWindow} nowMs={nowMs} onRetry={retry} />;
};

export default TransparencyPage;
