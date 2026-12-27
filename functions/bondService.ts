import { Account, Address, Contract, rpc, scValToNative, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { NETWORK_CONFIGS } from './config';

export interface BondPortfolio {
    /** Vault shares in the wallet. Shares locked in a DAO vote are held by the DAO and not counted. */
    shares: number;
    /** What those shares are worth in the pool now. */
    currentValueXLM: number;
}

type ReadVault = (method: string, ...args: xdr.ScVal[]) => Promise<bigint>;

const STROOPS = 10_000_000;
const READ_ONLY_ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

function vaultReader(network: 'testnet' | 'mainnet'): ReadVault {
    const config = NETWORK_CONFIGS[network];
    if (!config?.vaultContractId) throw new Error(`vaultContractId is not configured for ${network}`);
    const server = new rpc.Server(config.rpcUrl);
    const vault = new Contract(config.vaultContractId);

    return async (method, ...args) => {
        const tx = new TransactionBuilder(new Account(READ_ONLY_ACCOUNT, '0'), { fee: '100', networkPassphrase: config.passphrase })
            .addOperation(vault.call(method, ...args))
            .setTimeout(30)
            .build();
        const sim = await server.simulateTransaction(tx);
        if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(`${method} could not be read from the vault`);
        return BigInt(scValToNative(sim.result.retval));
    };
}

/** The wallet's shares and their value, read from the vault. Throws when a read fails. */
export async function getBondPortfolio(
    userAddress: string,
    network: 'testnet' | 'mainnet' = 'testnet',
    read: ReadVault = vaultReader(network)
): Promise<BondPortfolio> {
    const [shares, totalShares, totalDeposited] = await Promise.all([
        read('get_lp_shares', Address.fromString(userAddress).toScVal()),
        read('get_total_reinsurance_shares'),
        read('get_total_reinsurance_deposited'),
    ]);
    const value = totalShares > 0n ? (shares * totalDeposited) / totalShares : 0n;
    return { shares: Number(shares) / STROOPS, currentValueXLM: Number(value) / STROOPS };
}
