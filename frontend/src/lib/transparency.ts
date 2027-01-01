/**
 * Data for the public /transparency page. Read-only: nothing here can sign or
 * send, and it does not import the wallet code.
 */
import { Account, Contract, Networks, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { PHILIPPINE_REGIONS } from '../constants';
import { decodeChainEvents, readEventPages, rpcCaller, type ChainEvent } from './chainEventDecode';
import { toConsensusHold, type ConsensusHoldInfo } from './payoutHold';
import { toStormAlert, type StormAlertInfo } from './stormLockout';

/** contracts/deployments/current.json. A test compares them. */
export const VAULT_ID = 'CARODUWJWUBI5UPKQCAVGT7GXKJN65ZDVEOPSYCWPBGC6F5MYQJXCQZR';
const RPC_URL = 'https://soroban-testnet.stellar.org';
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'https://tyfi-yzbn.onrender.com';
const EXPLORER = 'https://stellar.expert/explorer/testnet';

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const vaultUrl = `${EXPLORER}/contract/${VAULT_ID}`;
export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** "212.5" from "2125000000". Works on the digits, so large amounts stay exact. */
export const formatStroops = (stroops: string): string => {
  const digits = stroops.padStart(8, '0');
  const whole = digits.slice(0, -7).replace(/\B(?=(\d{3})+$)/g, ',');
  const fraction = digits.slice(-7).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
};
