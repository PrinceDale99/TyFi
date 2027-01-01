export interface FarmData {
  /** True only after the vault took the premium. */
  isInsured?: boolean;
  id: string;
  farmerName: string;
  rsbsaNumber: string;
  farmName: string;
  region: string;
  season?: string;
  cropType: string;
  plantingDate: string;
  farmSize: number;
  initialInvestment: number;
  expectedHarvestValue: number;
  totalCropValue: number;
  latitude: number;
  longitude: number;
  phoneNumber?: string;
  coordinates?: {
    lat: number;
    lng: number;
  };
  hasClaimed?: boolean;
  claimedAmount?: number;
  claimedRatio?: number;
  /** Land ownership proof: Deed of Sale or Land Title document filename */
  landDocument?: {
    fileName: string;
    docType: 'deed_of_sale' | 'land_title';
    uploadedAt: string;
  };
  govSubsidyPercent?: number;
  ngoSubsidyPercent?: number;
  paymentPlan?: 'full' | '2-parts' | '4-parts';
}

export interface Farm extends FarmData {
  id: string;
  isInsured: boolean;
}

export interface CalculatorData {
  cropType: string;
  area: number;
  stage: 'Seedling' | 'Vegetative' | 'Reproductive' | 'Maturity';
  destructionLevel: number; // 0 to 100 percentage
  marketPrice: number;
  windSpeed: number;
  floodDepth: number;
  rainfall: number;
}

export interface WeatherData {
  temperature: number;
  windSpeed: number;
  windGusts: number;
  rainfall: number;
  rain: number;
  condition: string;
  weatherCode: number;
  humidity: number;
  pressure: number;
  timestamp: string;
  updatedAt?: Date;
  hourlyTime?: Date[];
  hourlyWindSpeed?: number[];
  hourlyWindGusts?: number[];
  hourlyPrecipitation?: number[];
  dailyTime?: Date[];
  dailyWindGustsMax?: number[];
  dailyPrecipitationSum?: number[];
  // New OpenWeather / Agromonitor fields
  visibility?: number;
  cloudCover?: number;
  damageEstimation?: number;
  aiDamageEstimation?: number;
  cropHealthIndex?: number;
  agromonitorStatus?: string;
  activeStorm?: {
    name: string;
    lat: number;
    lon: number;
    severity: string;
  } | null;
  oracleWindSpeed?: number | null;
  oracleMaxWindSpeed?: number | null;
  isTyphoonActive?: boolean;
  oracleTriggerMet?: boolean;
  oracleTimestamp?: string | null;
}

export interface Claim {
  id: string;
  date: string;
  amount: number;
  status: 'Paid' | 'Pending' | 'Rejected';
  trigger: string;
}

export interface Proposal {
  id: number;
  creator: string;
  description: string;
  actionType: string;
  votesFor: number;
  votesAgainst: number;
  executed: boolean;
  deadline: number;
  /** Last ledger on which votes are accepted. */
  deadlineLedger?: number;
  /** On-chain lifecycle status (mirrors get_proposal_status in the DAO contract). */
  status?: 'Active' | 'Passed' | 'Failed' | 'TimelockPending' | 'Executed' | 'Vetoed';
  paramValue?: number;
  paramRegion?: string;
  paramOracle?: string;
  paramOracleActive?: boolean;
  /** Supermajority threshold in basis points (e.g. 6000 = 60%). */
  requiredThresholdBps?: number;
  /** Minimum total votes (LP shares) for the proposal to be valid. */
  quorumRequired?: number;
  /** The connected wallet's vote on this proposal, if any. */
  myVote?: 'for' | 'against';
}

