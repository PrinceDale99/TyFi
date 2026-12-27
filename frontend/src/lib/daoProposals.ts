import { Account, Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { NETWORK_CONFIGS, type DaoProposalStatus } from './stellar';

/** QUORUM_BPS in the DAO contract: 30% of the LP-share snapshot must vote. */
export const DAO_QUORUM_BPS = 3_000;

const READ_ONLY_ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

/**
 * Mirrors get_proposal_status in contracts/tyfi_dao/src/lib.rs, computed locally so the
 * live poll doesn't need an extra RPC call per proposal.
 */
export const proposalStatus = (p: any, currentLedger: number): DaoProposalStatus => {
  if (p.vetoed) return 'Vetoed';
  if (p.executed) return 'Executed';
  if (currentLedger <= Number(p.deadline)) return 'Active';
  const votesFor = BigInt(p.votes_for ?? 0);
  const totalVotes = votesFor + BigInt(p.votes_against ?? 0);
  const quorumRequired = (BigInt(p.quorum_snapshot ?? 0) * BigInt(DAO_QUORUM_BPS)) / 10_000n;
  const thresholdMet = totalVotes > 0n && (votesFor * 10_000n) / totalVotes >= BigInt(p.required_threshold_bps ?? 0);
  if (totalVotes < quorumRequired || !thresholdMet) return 'Failed';
  return currentLedger < Number(p.timelock_until) ? 'TimelockPending' : 'Passed';
};

export interface ProposalSummary {
  id: number;
  description: string;
  status: DaoProposalStatus;
}

/** The newest proposals on the DAO contract. Throws when they cannot be read. */
export async function fetchRecentProposals(network: 'testnet' | 'mainnet', limit = 2): Promise<ProposalSummary[]> {
  const config = NETWORK_CONFIGS[network];
  const server = new rpc.Server(config.sorobanRpcUrl);
  const dao = new Contract(config.daoContractId);
  const read = async (method: string, ...args: xdr.ScVal[]) => {
    const tx = new TransactionBuilder(new Account(READ_ONLY_ACCOUNT, '0'), { fee: '100', networkPassphrase: config.passphrase })
      .addOperation(dao.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(`${method} could not be read from the DAO`);
    return scValToNative(sim.result.retval);
  };

  const [count, ledger] = await Promise.all([read('get_proposal_count'), server.getLatestLedger()]);
  const newest = Number(count);
  const ids = Array.from({ length: Math.min(limit, newest) }, (_, i) => newest - i);
  const proposals = await Promise.all(ids.map(id => read('get_proposal', nativeToScVal(id, { type: 'u64' }))));
  return proposals.filter(Boolean).map(p => ({
    id: Number(p.id),
    description: String(p.description),
    status: proposalStatus(p, ledger.sequence),
  }));
}
