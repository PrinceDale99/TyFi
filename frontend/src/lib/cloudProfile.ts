/**
 * Keeps the wallet's profile on this device and in the cloud the same.
 *
 * The owner confirms once with their wallet or passkey. After that, changes are
 * saved with the token from that confirmation until it expires. When another device
 * saved in between, both sets of changes are merged, so neither is lost.
 */
import { keepOnThisDevice, type LoadResult, type Network, type SavedProfile } from './savedProfile';
import { BACKEND_URL } from './transparency';

const FIELDS = ['role', 'farms', 'claims', 'isVerified', 'hasAgreedToLegal', 'profileForm'] as const;
type Item = Record<string, unknown>;
/** What this device knows about the cloud copy. `base` is the profile both had last. */
interface Known { token?: string; tokenExpiresAt?: number; revision: number; base: SavedProfile | null }

const isObject = (v: unknown): v is Item => !!v && typeof v === 'object' && !Array.isArray(v);
/** Text that is the same for equal values. The database returns keys in another order. */
const text = (v: unknown): string => JSON.stringify(v, (_k, x) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? '';
const same = (a: unknown, b: unknown) => text(a) === text(b);

/** Only the saved fields that have a value. */
export const fieldsOf = (profile: unknown): SavedProfile =>
  Object.fromEntries(FIELDS.flatMap((f) => { const v = (profile as Item | null)?.[f]; return v === undefined || v === null ? [] : [[f, v]]; }));
const isUseful = (p: SavedProfile) => !!p.role || !!p.farms?.length || p.isVerified === true;
/** No, none and missing all mean the same here. */
const isBlank = (v: unknown) => v === undefined || v === null || v === false || v === '' || (Array.isArray(v) ? !v.length : isObject(v) && !Object.keys(v).length);
/** Fields missing here are not a change: the cloud keeps its own. */
const hasChanges = (local: SavedProfile, base: SavedProfile | null) => FIELDS.some((f) => local[f] !== undefined && !(isBlank(local[f]) && isBlank(base?.[f])) && !same(local[f], base?.[f]));

/** One value: the side that changed wins, and this device wins when both did. */
const pick = (base: unknown, local: unknown, remote: unknown) => {
  if (local === undefined || local === null || local === '') return base !== undefined && same(remote, base) ? local ?? remote : remote ?? local;
  return base !== undefined && same(local, base) ? remote ?? local : local;
};

/**
 * Farms and claims, by id. Something removed on one side stays removed, unless the other side
 * changed it. The cloud's order is kept, so two devices never save back and forth over the order.
 */
function mergeList(base: unknown[] = [], local: unknown[] = [], remote: unknown[] = []): unknown[] {
  const byId = (list: unknown[]) => new Map(list.filter(isObject).map((x) => [String(x.id ?? text(x)), x]));
  const [b, l, r] = [byId(base), byId(local), byId(remote)];
  return [...new Set([...r.keys(), ...l.keys()])].flatMap((id) => {
    const [was, mine, theirs] = [b.get(id), l.get(id), r.get(id)];
    if (mine && theirs) return [was && same(mine, was) ? theirs : mine];
    const only = (mine ?? theirs)!;
    return was && same(only, was) ? [] : [only];
  });
}

export function mergeProfiles(base: SavedProfile | null, local: SavedProfile, remote: SavedProfile): SavedProfile {
  const form: Item = {};
  for (const k of new Set([...Object.keys(remote.profileForm ?? {}), ...Object.keys(local.profileForm ?? {})])) form[k] = pick(base?.profileForm?.[k], local.profileForm?.[k], remote.profileForm?.[k]);
  return fieldsOf({
    role: pick(base?.role, local.role, remote.role),
    farms: mergeList(base?.farms, local.farms, remote.farms),
    claims: mergeList(base?.claims, local.claims, remote.claims),
    // Nothing in the app takes these back, so a yes on either side stays.
    isVerified: local.isVerified === true || remote.isVerified === true,
    hasAgreedToLegal: local.hasAgreedToLegal === true || remote.hasAgreedToLegal === true,
    ...(Object.keys(form).length ? { profileForm: form } : {}),
  });
}

/** `confirm`: there are changes, and the owner has to confirm before they can be saved. */
export type CloudStatus = 'idle' | 'confirm' | 'saving' | 'saved' | 'failed';
export interface CloudOptions {
  address: string;
  network: Network;
  /** The copy on this device changed, so the app should read it again. */
  onMerged: () => void | Promise<void>;
  onStatus: (status: CloudStatus) => void;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  fetchFn?: typeof fetch;
  now?: () => number;
  waitMs?: number;
  retryMs?: number;
}

const cloudKey = (address: string, network: Network) => `typhoon_vault_cloud_${network}_${address}`;
const readJson = <T>(storage: Pick<Storage, 'getItem'>, key: string): T | null => {
  try { return JSON.parse(storage.getItem(key) ?? 'null') as T | null; } catch { return null; }
};

/** Signing out ends the session in this browser. What was last saved is remembered. */
export function forgetCloudSession(address: string, network: Network, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const known = readJson<Known>(storage, cloudKey(address, network));
  if (known) storage.setItem(cloudKey(address, network), JSON.stringify({ revision: known.revision, base: known.base }));
}

export function createCloudProfile({ address, network, onMerged, onStatus, storage = localStorage, fetchFn = fetch, now = Date.now, waitMs = 1500, retryMs = 60_000 }: CloudOptions) {
  const key = cloudKey(address, network);
  const known = (): Known => readJson<Known>(storage, key) ?? { revision: 0, base: null };
  const remember = (next: Known) => storage.setItem(key, JSON.stringify(next));
  const local = () => fieldsOf(readJson(storage, `typhoon_vault_${network}_${address}`));
  const unsaved = () => isUseful(local()) && hasChanges(local(), known().base);
  const token = () => { const k = known(); return k.token && (k.tokenExpiresAt ?? 0) > now() ? k.token : null; };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  let stopped = false;
  const say = (status: CloudStatus) => { if (!stopped) onStatus(status); };
  const later = (ms: number) => { clearTimeout(timer); if (!stopped) timer = setTimeout(() => void flush(), ms); };

  /** Joins the cloud copy into this device's copy. Always reads this device's copy fresh. */
  async function take(remote: SavedProfile | null, revision: number) {
    // The app would not hear about it, and would later write its old copy back.
    if (stopped) return;
    const k = known();
    if (!remote) return remember({ ...k, revision, base: null });
    const theirs = fieldsOf(remote);
    // Revision 0 was never saved by this version: it may be old, or belong to a linked account.
    // An empty copy here is a new or cleared device, not somebody deleting every farm.
    const merged = mergeProfiles(revision > 0 && isUseful(local()) ? k.base : null, local(), theirs);
    const different = hasChanges(merged, local());
    remember({ ...k, revision, base: revision > 0 ? theirs : null });
    if (different && keepOnThisDevice(address, network, merged, storage)) await onMerged();
  }

  async function post(path: 'save' | 'current', body: unknown) {
    const res = await fetchFn(`${BACKEND_URL}/api/profile/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const answer = (await res.json().catch(() => null)) as Item | null;
    if (res.status === 401) forgetCloudSession(address, network, storage);
    return { status: res.status, answer };
  }
  const isCopy = (a: Item | null): a is Item & { revision: number } => typeof a?.revision === 'number';

  async function save() {
    for (let tries = 0; tries < 4 && unsaved(); tries++) {
      if (stopped) return;
      if (!token()) return say('confirm');
      say('saving');
      const sent = local();
      const { status, answer } = await post('save', { profile: sent, revision: known().revision });
      if (status === 200 && isCopy(answer)) remember({ ...known(), revision: answer.revision, base: { ...known().base, ...sent } });
      else if (status === 409 && isCopy(answer)) await take(answer.profile as SavedProfile | null, answer.revision);
      else if (status === 401) return say('confirm');
      else throw new Error(`save ${status}`);
    }
    if (unsaved()) return later(waitMs); // it kept changing while saving
    say('saved');
  }

  /** Saves now if there is anything to save. One save runs at a time. */
  async function flush(): Promise<void> {
    clearTimeout(timer);
    if (running) return running;
    if (!unsaved()) return say('idle');
    running = save().catch(() => { say('failed'); later(retryMs); }).finally(() => { running = null; });
    return running;
  }

  return {
    /** Call when the copy on this device may have changed. */
    changed() {
      if (!unsaved()) return;
      if (token()) later(waitMs); else say('confirm');
    },
    flush,
    /** Call with the answer after the owner confirmed. */
    async confirmed(result: LoadResult) {
      if (!result.session) return;
      remember({ ...known(), token: result.session.token, tokenExpiresAt: result.session.tokenExpiresAt });
      await take('profile' in result ? result.profile : null, result.session.revision);
      await flush();
    },
    /** Picks up what another device saved, without asking the owner again. */
    async refresh() {
      if (!token()) return;
      try {
        const { status, answer } = await post('current', {});
        if (status === 200 && isCopy(answer) && (answer.revision !== known().revision || !isUseful(local()))) await take(answer.profile as SavedProfile | null, answer.revision);
      } catch { /* the copy on this device is still good */ }
    },
    stop() { stopped = true; clearTimeout(timer); },
  };
}
