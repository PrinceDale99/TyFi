import { beforeEach, expect, it, vi } from 'vitest';
import { getDoc, getDocs } from 'firebase/firestore';
import { getActiveSubsidyRequests, getSponsoredFarms, getUserProfile } from './firebaseService';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => Object.fromEntries(
  ['collection', 'addDoc', 'query', 'where', 'getDocs', 'orderBy', 'limit', 'serverTimestamp', 'deleteDoc', 'doc', 'getDoc', 'setDoc'].map((f) => [f, vi.fn()]),
));
const denied = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

it('a refused list is null, not an empty list', async () => {
  vi.mocked(getDocs).mockRejectedValue(denied);
  expect(await getActiveSubsidyRequests('testnet')).toBeNull();
  expect(await getSponsoredFarms('GABC', 'testnet')).toBeNull();
});

it('a list with nothing in it is still empty', async () => {
  vi.mocked(getDocs).mockResolvedValue({ docs: [] } as never);
  expect(await getActiveSubsidyRequests('testnet')).toEqual([]);
  expect(await getSponsoredFarms('GABC', 'testnet')).toEqual([]);
});

it('a refused profile is not the same as no profile', async () => {
  vi.mocked(getDoc).mockRejectedValue(denied);
  expect(await getUserProfile('GABC')).toBeUndefined();
  vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as never);
  expect(await getUserProfile('GABC')).toBeNull();
});
