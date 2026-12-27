import { GoogleGenerativeAI } from '@google/generative-ai';
import { logEvent } from './logger';
import { safeInitiatePayout } from './payoutService';
import { captureGeminiGeneration, createAiTraceId } from './aiObservability';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);

export interface LoanPrediction {
    approved: boolean;
    recommendedAmountXlm: number;
    predictedYieldPercentage: number;
    reasoning: string;
}

type AiConversationContext = {
    distinctId?: string;
};

/**
 * Uses Gemini AI to analyze a farmer's situation and predict their upcoming crop yield
 * after a storm. Determines if a rebuilding microloan is viable.
 */
export async function predictCropYieldAndLoan(
    farmSizeHectares: number, 
    cropType: string, 
    region: string, 
    historicalYield: number,
    damagePercentage: number,
    context: AiConversationContext = {}
): Promise<LoanPrediction> {
    if (!GEMINI_API_KEY) {
        throw new Error("GEMINI_API_KEY is not set.");
    }

    const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

    const prompt = `
    You are an AI agricultural actuary. A farmer in ${region} growing ${cropType} on ${farmSizeHectares} hectares 
    just suffered ${damagePercentage}% damage from a typhoon. Their historical yield before storms is ${historicalYield} tons/hectare.
    
    Predict their expected yield recovery percentage for the next season if given a rebuilding micro-loan.
    Determine if they should be approved for an uncollateralized rebuilding micro-loan, and recommend a loan amount in XLM 
    (assume 1 XLM = 0.10 USD, and they need about 200 USD per hectare to replant, scaling down based on remaining undamaged crops).
    Maximum loan is 5000 XLM.

    Respond STRICTLY in JSON format with no markdown wrappers or extra text:
    {
      "approved": boolean,
      "recommendedAmountXlm": number,
      "predictedYieldPercentage": number,
      "reasoning": "string"
    }
    `;

    const traceId = createAiTraceId();
    const startedAt = Date.now();

    try {
        const result = await model.generateContent(prompt);
        const responseText = result.response.text().trim().replace(/```json/g, '').replace(/```/g, '');
        await captureGeminiGeneration({
            ...context,
            traceId,
            model: 'gemini-2.5-flash',
            input: [{ role: 'user', content: prompt }],
            output: responseText,
            latencyMs: Date.now() - startedAt,
        });
        
        const prediction: LoanPrediction = JSON.parse(responseText);
        await logEvent('INFO', 'AI Microloan Prediction generated', prediction);
        return prediction;
    } catch (error: any) {
        await captureGeminiGeneration({
            ...context,
            traceId,
            model: 'gemini-2.5-flash',
            input: [{ role: 'user', content: prompt }],
            latencyMs: Date.now() - startedAt,
            error: error.message,
        });
        await logEvent('ERROR', 'AI Microloan Prediction failed', { error: error.message });
        throw new Error('Failed to generate loan prediction');
    }
}

export interface MicroloanDeps {
    predict: typeof predictCropYieldAndLoan;
    /** Sends the loan to the vault. Resolves to the confirmed transaction hash, or null when it was not confirmed. */
    originate: (address: string, amountXlm: number) => Promise<string | null>;
    payout: typeof safeInitiatePayout;
}

const defaultDeps: MicroloanDeps = {
    predict: predictCropYieldAndLoan,
    // The backend does not send the vault's loan transaction yet, so no loan can be confirmed.
    originate: async () => null,
    payout: safeInitiatePayout,
};

/**
 * Microloan pipeline: AI prediction, then the loan on Soroban, then the fiat payout.
 * Without a confirmed on-chain transaction the loan is not recorded as made and nothing is paid.
 */
export async function executeMicroloanPipeline(
    address: string, 
    farmData: any, 
    paymentMethod: string, 
    paymentAccount: string,
    deps: MicroloanDeps = defaultDeps
) {
    // 1. AI Prediction
    const prediction = await deps.predict(
        farmData.farmSizeHectares,
        farmData.cropType,
        farmData.region,
        farmData.historicalYield,
        farmData.damagePercentage,
        { distinctId: address }
    );

    if (!prediction.approved) {
        await logEvent('INFO', 'Microloan denied by AI', { address, reasoning: prediction.reasoning });
        return { success: false, reason: prediction.reasoning };
    }

    // 2. The loan itself, on-chain
    const txHash = await deps.originate(address, prediction.recommendedAmountXlm).catch(async (error: any) => {
        await logEvent('ERROR', 'Microloan transaction failed', { address, error: error.message });
        return null;
    });
    if (!txHash) {
        await logEvent('WARNING', 'Microloan not made: no confirmed on-chain transaction', { address });
        return { success: false, reason: 'The loan was not made: it was not confirmed on-chain. No money was sent.' };
    }
    await logEvent('INFO', `Microloan of ${prediction.recommendedAmountXlm} XLM confirmed on-chain`, { address, txHash });

    // 3. Fiat payout
    const offrampResult = await deps.payout(
      prediction.recommendedAmountXlm,
      { provider: paymentMethod, accountNumber: paymentAccount, method: 'fiat' },
      { source: 'MICROLOAN_PIPELINE', walletAddress: address }
    );
    
    await logEvent('INFO', 'Microloan payout handed over', { address, mode: offrampResult.mode, txId: offrampResult.txId });

    return { 
        success: true, 
        txHash,
        loanAmount: prediction.recommendedAmountXlm, 
        prediction: prediction.predictedYieldPercentage,
        offrampResult 
    };
}
