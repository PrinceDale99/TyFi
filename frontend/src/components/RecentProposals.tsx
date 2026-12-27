import type { ProposalSummary } from '../lib/daoProposals';

const LABELS: Record<ProposalSummary['status'], string> = {
  Active: 'Voting open',
  TimelockPending: 'Passed, waiting',
  Passed: 'Passed',
  Executed: 'Done',
  Failed: 'Did not pass',
  Vetoed: 'Vetoed',
};

/** The newest DAO proposals, read from the contract. `null` means they could not be read. */
export const RecentProposals = ({ proposals }: { proposals: ProposalSummary[] | 'loading' | null }) => {
  if (proposals === 'loading') return <p className="text-sm text-slate-400">Loading proposals...</p>;
  if (proposals === null) return <p className="text-sm text-slate-400">Proposals are unavailable right now.</p>;
  if (proposals.length === 0) return <p className="text-sm text-slate-400">There are no proposals yet.</p>;
  return (
    <>
      {proposals.map(p => (
        <div key={p.id} className="bg-black/40 border border-purple-500/20 p-5 rounded-xl">
          <div className="flex justify-between items-start gap-3 mb-2">
            <span className="text-xs font-mono text-purple-400 bg-purple-950/50 px-2 py-1 rounded">Proposal #{p.id}</span>
            <span className="text-xs font-bold text-slate-300">{LABELS[p.status]}</span>
          </div>
          <p className="text-white font-medium break-words">{p.description}</p>
        </div>
      ))}
    </>
  );
};
