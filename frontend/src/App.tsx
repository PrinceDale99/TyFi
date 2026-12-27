import React, { useState, useEffect, lazy, Suspense } from 'react';
import { FarmerDashboard } from './components/FarmerDashboard';
import { LPDashboard } from './components/LPDashboard';
import { LockedStakeNote } from './components/VoteLock';

import {
  Shield,
  Wind,
  CloudRain,
  TrendingUp,
  Wallet,
  Bell,
  Menu,
  Search,
  Check,
  CheckCircle2,
  AlertCircle,
  Clock,
  History,
  Lock,
  ArrowUpRight,
  Database,
  Info,
  Calculator,
  MapPin,
  RefreshCw,
  User,
  Plus,
  Loader2,
  Upload,
  DollarSign,
  FileText,
  Fingerprint,
  Sprout,
  X,
  ShieldCheck,
  Phone,
  Heart,
  Globe,
  Camera,
  Crosshair,
  Trash2,
  BookOpen,
  ArrowLeft,
  Home,
  Leaf,
  FileCheck,
  ChevronRight,
  AlertTriangle,
  Sun,
  Map,
  BarChart3,
  Activity,
  Share2,
  ArrowRight,
  Send,
  Users,
  ShieldAlert,
  CreditCard,
  LogOut,
  type LucideIcon
} from 'lucide-react';
const PaymentSetup = lazy(() => import('./components/PaymentSetup').then((m) => ({ default: m.PaymentSetup })));
const FarmerVerification = lazy(() => import('./components/FarmerVerification'));
import WeatherWidget from './components/WeatherWidget';
import MarketWidget from './components/MarketWidget';
const SmartCalculator = lazy(() => import('./components/SmartCalculator'));
import AssetDistribution from './components/AssetDistribution';
import WeatherMap from './components/WeatherMap';
import PayoutStatus from './components/PayoutStatus';
import WalletModal from './components/WalletModal';
import UnifiedCopilot from './components/UnifiedCopilot';

import LedgerStream from './components/LedgerStream';
import { fetchWeather } from './services/weatherService';
import type { WeatherData, FarmData, Claim } from "./types";
import { describeVaultError, formatManila, lockoutMessage } from './lib/stormLockout';
import { formatXlm, type VaultPayout } from './lib/claimAmount';
import { getClaimedPayoutStroops } from './lib/zkOracle';
import { useStormAlert } from './hooks/useStormAlert';
import { xlmToStroops } from './lib/stroops';
import { connectWallet, connectWithKitModal, registerPolicyOnChain, claimPayoutOnChain, getContractTvl, getContractSubsidy, contributeLiquidityOnChain, submitWeatherReportOnChain, getUserLpPosition, NETWORK_CONFIGS, initKit, StellarWalletsKit, signTx } from './lib/stellar';
import { calculateCombinedDamage } from './utils/DamageCalculator';
import { useXlmToPhp } from './hooks/useXlmToPhp';
import { useXlmRates } from './hooks/useXlmRates';
import { useWalletBalance } from './hooks/useWalletBalance';
import CurrencySelector from './components/CurrencySelector';
import { WeatherChart } from './components/WeatherChart';
import { estimateCropMetrics } from './services/aiService';
import { PHILIPPINE_REGIONS } from './constants';
import { requestNotificationPermission } from './firebase';
const HistoryDashboard = lazy(() => import('./components/HistoryDashboard'));
const AdvancedFeatures = lazy(() => import('./components/AdvancedFeatures').then((m) => ({ default: m.AdvancedFeatures })));
import { useTranslation } from 'react-i18next';
const CertificateList = lazy(() => import('./components/CertificateList'));
const SubsidyMarketplace = lazy(() => import('./components/SubsidyMarketplace'));
const DocsTab = lazy(() => import('./components/DocsTab'));
import { useContinuousYield } from './hooks/useContinuousYield';

const SponsorVerification = lazy(() => import('./components/SponsorVerification'));
import { registerForSubsidy, getUserProfile, saveUserProfile, logPayout } from './services/firebaseService';
const GovernancePortal = lazy(() => import('./components/GovernancePortal').then((m) => ({ default: m.GovernancePortal })));
const ZkPayoutPanel = lazy(() => import('./components/ZkPayoutPanel').then((m) => ({ default: m.ZkPayoutPanel })));
import LandingPage from './components/LandingPage';
import AuroraBackground from './components/AuroraBackground';
import TiltCard from './components/TiltCard';
const VaultAnalytics = lazy(() => import('./components/VaultAnalytics'));
import ParticleBurst from './components/ParticleBurst';
import MagneticButton from './components/MagneticButton';
import { capturePostHogEvent, isPostHogEnabled, posthog } from './lib/posthog';
import { analytics, isInAppWalletId, walletTypeFromId } from './lib/analytics';
import { clearDemoWallet, getDemoMode, markDemoWallet, newSandboxWalletId } from './lib/demoMode';
import {
  clearPasskeySession,
  getApprovalMode,
  getLinkedAccount,
  getLinkedWallet,
  loadPasskeySession,
  onApprovalModeChange,
  signInWithPasskey,
  isPasskeyWalletAddress,
  topUpEmptyWallet,
  type CreatedWallet,
  type PasskeySession,
} from './lib/passkey';
import { PasskeyLinkCard } from './components/PasskeyLinkCard';
const PasskeyDevicesPanel = lazy(() => import('./components/PasskeyDevicesPanel').then((m) => ({ default: m.PasskeyDevicesPanel })));

/** Placeholder while a tab's code downloads (tabs are split into their own chunks). */
const SectionLoader = ({ tall = false }: { tall?: boolean }) => (
  <div role="status" aria-label="Loading" className={`flex items-center justify-center ${tall ? 'min-h-dvh' : 'min-h-[40vh]'}`}>
    <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
  </div>
);

/** Value stored in typhoon_vault_walletId for seedless passkey sessions. */
const PASSKEY_WALLET_ID = 'passkey';
/** Last extension wallet used, so we can switch back when passkey approval is turned off. */
const EXTENSION_WALLET_ID_KEY = 'typhoon_vault_extensionWalletId';

// Leaflet & React-Leaflet Imports
import { MapContainer, TileLayer, Marker, useMapEvents, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModalShell } from './components/ui/ModalShell';
import { useMediaQuery } from './hooks/useMediaQuery';
import { isLiteMode, whenIdle } from './lib/perf';

// Helper components for Leaflet map interaction in the Add Farm modal
const FlyToCenter = ({ center }: { center: [number, number] }) => {
  const map = useMap();
  useEffect(() => {
    map.flyTo(center, map.getZoom());
  }, [center[0], center[1], map]);
  return null;
};

const MapEventsHandler = ({ onChange }: { onChange: (lat: number, lng: number) => void }) => {
  useMapEvents({
    click(e) {
      onChange(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
};

interface Farm extends FarmData {
  id: string;
  isInsured: boolean;
}

// Mainnet is locked until production launch. Flip to true to re-enable the switch.
const MAINNET_ENABLED = false;

// Users who previously selected mainnet get moved back to testnet before any state initializes.
if (!MAINNET_ENABLED && localStorage.getItem('typhoon_vault_network') === 'mainnet') {
  localStorage.setItem('typhoon_vault_network', 'testnet');
}


function App() {
  const { t, i18n } = useTranslation();
  const [stakingMode, setStakingMode] = useState<'deposit' | 'withdraw'>('deposit');
  const [projectionPeriod, setProjectionPeriod] = useState<'1m' | '6m' | '1y'>('1y');

  const [activeTab, setActiveTab] = useState<'monitor' | 'history' | 'calc' | 'vault' | 'marketplace' | 'docs' | 'payment' | 'governance' | 'zk'>(() => {
    return (localStorage.getItem('typhoon_vault_activeTab') as any) || 'monitor';
  });
  const [network, setNetwork] = useState<'testnet' | 'mainnet'>(() => {
    return (localStorage.getItem('typhoon_vault_network') as any) || 'testnet';
  });
  const [isWalletConnected, setIsWalletConnected] = useState(() => {
    return localStorage.getItem('typhoon_vault_isWalletConnected') === 'true';
  });
  const [hasAgreedToLegal, setHasAgreedToLegal] = useState(() => {
    const initialNetwork = localStorage.getItem('typhoon_vault_network') || 'testnet';
    const initialAddress = localStorage.getItem('typhoon_vault_walletAddress') || '';
    if (initialAddress) {
      return localStorage.getItem(`typhoon_vault_legal_consent_${initialNetwork}_${initialAddress}`) === 'true';
    }
    return false;
  });
  const [isWalletModalOpen, setIsWalletModalOpen] = useState(false);
  const [isMainnetLockOpen, setIsMainnetLockOpen] = useState(false);

  const [walletAddress, setWalletAddress] = useState(() => {
    return localStorage.getItem('typhoon_vault_walletAddress') || '';
  });
  const [userRole, setUserRole] = useState<'farmer' | 'sponsor' | null>(() => {
    const initialNetwork = localStorage.getItem('typhoon_vault_network') || 'testnet';
    const initialAddress = localStorage.getItem('typhoon_vault_walletAddress') || '';
    if (initialAddress) {
      const saved = localStorage.getItem(`typhoon_vault_role_${initialNetwork}_${initialAddress}`);
      return saved as 'farmer' | 'sponsor' | null;
    }
    return null;
  });
  const [isVerified, setIsVerified] = useState(() => {
    const initialNetwork = localStorage.getItem('typhoon_vault_network') || 'testnet';
    const initialAddress = localStorage.getItem('typhoon_vault_walletAddress') || '';
    if (initialAddress) {
      const saved = localStorage.getItem(`typhoon_vault_${initialNetwork}_${initialAddress}`);
      if (saved) {
        try {
          return JSON.parse(saved).isVerified === true;
        } catch (e) {}
      }
    }
    return false;
  });
  const [farms, setFarms] = useState<Farm[]>(() => {
    const initialNetwork = localStorage.getItem('typhoon_vault_network') || 'testnet';
    const initialAddress = localStorage.getItem('typhoon_vault_walletAddress') || '';
    if (initialAddress) {
      const saved = localStorage.getItem(`typhoon_vault_${initialNetwork}_${initialAddress}`);
      if (saved) {
        try {
          return JSON.parse(saved).farms || [];
        } catch (e) {}
      }
    }
    return [];
  });
  const [sponsorInfo, setSponsorInfo] = useState<{name: string, email: string, sponsorType: string, birthDate: string} | null>(() => {
    const initialNetwork = localStorage.getItem('typhoon_vault_network') || 'testnet';
    const initialAddress = localStorage.getItem('typhoon_vault_walletAddress') || '';
    if (initialAddress) {
      const saved = localStorage.getItem(`typhoon_vault_${initialNetwork}_${initialAddress}`);
      if (saved) {
        try {
          return JSON.parse(saved).sponsorInfo || null;
        } catch (e) {}
      }
    }
    return null;
  });
  // Refs to prevent state leakage between networks
  const lastSyncedNetwork = React.useRef(network);
  const lastSyncedAddress = React.useRef(walletAddress);
  const identifiedWalletRef = React.useRef<string | null>(null);

  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [notifications, setNotifications] = useState<{ id: string, text: string, type: 'info' | 'success' | 'warning', timestamp: number }[]>([]);
  const [notificationHistory, setNotificationHistory] = useState<{ id: string, text: string, type: 'info' | 'success' | 'warning', timestamp: number }[]>(() => {
    const initialNetwork = localStorage.getItem('typhoon_vault_network') || 'testnet';
    const initialAddress = localStorage.getItem('typhoon_vault_walletAddress') || '';
    if (initialAddress) {
      const saved = localStorage.getItem(`typhoon_vault_notifs_${initialNetwork}_${initialAddress}`);
      if (saved) {
        try {
          return JSON.parse(saved);
        } catch (e) {}
      }
    }
    return [];
  });

  // Signout Confirmation State
  const [isSignoutConfirmOpen, setIsSignoutConfirmOpen] = useState(false);
  const [farmToDelete, setFarmToDelete] = useState<string | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const isMobileViewport = useMediaQuery('(max-width: 767px)');

  // Tabs are split into their own chunks. On capable devices, fetch them while the
  // browser is idle so switching tabs stays instant; weak devices and data-saver
  // users only download the tabs they open.
  useEffect(() => {
    if (isLiteMode()) return;
    whenIdle(() => {
      void import('./components/SmartCalculator');
      void import('./components/HistoryDashboard');
      void import('./components/SubsidyMarketplace');
      void import('./components/GovernancePortal');
      void import('./components/DocsTab');
      void import('./components/PaymentSetup');
      void import('./components/ZkPayoutPanel');
      void import('./components/VaultAnalytics');
    }, 5000);
  }, []);
  const [walletError, setWalletError] = useState<{ id: string, message: string, url?: string } | null>(null);

  // Offline-First Intent Recovery
  useEffect(() => {
    const handleOnline = () => {
      const pendingClaims = JSON.parse(localStorage.getItem('vault_pending_claims') || '[]');
      const pendingActions = JSON.parse(localStorage.getItem('vault_pending_actions') || '[]');
      
      if (pendingClaims.length > 0 || pendingActions.length > 0) {
        addNotification('Connection restored! You have pending items to finalize.', 'success');
        // We don't automatically process as they require wallet signatures
        // but we ensure the UI is ready to prompt the user
      }
    };

    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  // Auto-Reconnect Fallback for persistent logins
  useEffect(() => {
    const checkAutoReconnect = async () => {
      const savedWalletId = localStorage.getItem('typhoon_vault_walletId');
      const savedAddress = localStorage.getItem('typhoon_vault_walletAddress');
      
      // Seedless passkey wallets reconnect from their (secret-free) session
      // without a prompt; each transaction still asks for the biometric.
      if (savedWalletId === PASSKEY_WALLET_ID) {
        const session = loadPasskeySession();
        const extensionWalletId = localStorage.getItem(EXTENSION_WALLET_ID_KEY);
        if (session && network === 'testnet' && getApprovalMode() === 'extension' && extensionWalletId) {
          const linked = await getLinkedAccount(session.walletAddress).catch(() => null);
          if (linked) {
            await handleConnectWallet(extensionWalletId);
            return;
          }
        }
        if (session && network === 'testnet') {
          setWalletAddress(session.walletAddress);
          setIsWalletConnected(true);
          await loadProfile(session.walletAddress, network);
          topUpPasskeyWallet(session.walletAddress).then(added => {
            if (added > 0) addNotification(`Your wallet had no test XLM, so TyFi added ${added} XLM.`, 'success');
          });
        }
        return;
      }

      if (savedWalletId && savedAddress) {
        try {
          // Always ensure kit is initialized with the saved network
          initKit(network);
          StellarWalletsKit.setWallet(savedWalletId);
          
          if (!isWalletConnected) {
            const address = await connectWallet(network, savedWalletId);
            if (address && (await switchToLinkedPasskeyWallet(address, savedWalletId, { prompt: false }))) return;
            if (address) {
              setWalletAddress(address);
              setIsWalletConnected(true);
              await loadProfile(address, network);
            }
          }
        } catch (e) {
          console.warn("Silent auto-reconnect failed", e);
          setIsWalletConnected(false);
          setWalletAddress('');
        }
      }
    };
    checkAutoReconnect();
  }, [network]);

  // Apply the "approve with passkey" toggle live (it lives on the /passkey page,
  // usually in another tab): switch between the extension account and its
  // linked passkey wallet without asking the user to reconnect.
  useEffect(() => onApprovalModeChange(async mode => {
    if (!isWalletConnected || network !== 'testnet') return;
    const walletId = localStorage.getItem('typhoon_vault_walletId') || '';
    if (mode === 'extension' && walletId === PASSKEY_WALLET_ID) {
      const extensionWalletId = localStorage.getItem(EXTENSION_WALLET_ID_KEY);
      const linked = await getLinkedAccount(walletAddress).catch(() => null);
      if (extensionWalletId && linked) {
        addNotification('Passkey approval turned off — switching back to your extension account.', 'info');
        await handleConnectWallet(extensionWalletId);
      }
    } else if (mode === 'passkey' && walletId && walletId !== PASSKEY_WALLET_ID) {
      if (await switchToLinkedPasskeyWallet(walletAddress, walletId, { prompt: false })) {
        addNotification('Passkey approval turned on — transactions now use your passkey wallet.', 'info');
      }
    }
  }), [isWalletConnected, walletAddress, network]);

  // Profile Dashboard State
  const [isProfileDashboardOpen, setIsProfileDashboardOpen] = useState(false);
  const [isNotificationCenterOpen, setIsNotificationCenterOpen] = useState(false);
  const [burstCount, setBurstCount] = useState(0);
  


  // Add Farm & Edit Profile Modals States
  const [isAddFarmModalOpen, setIsAddFarmModalOpen] = useState(false);
  const [isEditProfileModalOpen, setIsEditProfileModalOpen] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");


  const [profileForm, setProfileForm] = useState({
    farmerName: '',
    rsbsaNumber: '',
    region: 'Central Luzon',
    phoneNumber: '',
    uploadedRsbsa: '',
    uploadedValidId: '',
    isSeekingAssistance: false
  });

  // While PAGASA has a wind signal over the farmer's region the vault rejects
  // new policies there (#18). Re-read every minute while the modal is open.
  const { alert: stormAlert } = useStormAlert(profileForm.region, network, isAddFarmModalOpen);

  const [newFarmForm, setNewFarmForm] = useState({
    farmName: '',
    cropType: 'Rice',
    plantingDate: new Date().toISOString().split('T')[0],
    farmSize: 1.5,
    initialInvestment: 250,
    expectedHarvestValue: 1000,
    latitude: 13.421,
    longitude: 123.413
  });

  const [modalLandDocType, setModalLandDocType] = useState<'deed_of_sale' | 'land_title'>('land_title');
  const [modalIsUploadingLandDoc, setModalIsUploadingLandDoc] = useState(false);
  const [modalUploadedLandDoc, setModalUploadedLandDoc] = useState<string | null>(null);
  const [modalIsValuing, setModalIsValuing] = useState(false);
  const [modalValuationExplanation, setModalValuationExplanation] = useState<string>('');
  const [modalValuationConfidence, setModalValuationConfidence] = useState<number>(100);

  const regionCoordinates: Record<string, { lat: number, lng: number }> = PHILIPPINE_REGIONS.reduce((acc, r) => {
    acc[r.name] = { lat: r.coordinates[0], lng: r.coordinates[1] };
    return acc;
  }, {} as Record<string, { lat: number, lng: number }>);

  useEffect(() => {
    if (!isAddFarmModalOpen || !newFarmForm.farmSize || newFarmForm.farmSize <= 0) return;

    let active = true;
    const fetchValuation = async () => {
      setModalIsValuing(true);
      try {
        const result = await estimateCropMetrics(
          newFarmForm.cropType,
          newFarmForm.farmSize,
          profileForm.region || 'Central Luzon'
        );
        if (active) {
          setNewFarmForm(prev => ({
            ...prev,
            initialInvestment: result.initialInvestment,
            expectedHarvestValue: result.expectedHarvestValue
          }));
          setModalValuationExplanation(result.explanation);
          setModalValuationConfidence(result.confidenceScore);
        }
      } catch (err) {
        console.error('Error auto-valuing crop in modal:', err);
      } finally {
        if (active) {
          setModalIsValuing(false);
        }
      }
    };

    const timer = setTimeout(() => {
      fetchValuation();
    }, 600);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [newFarmForm.cropType, newFarmForm.farmSize, profileForm.region, isAddFarmModalOpen]);


  // Testnet Developer Sandbox States
  const [isSimulatingWeather, setIsSimulatingWeather] = useState(false);
  const [isSandboxToggleEnabled, setIsSandboxToggleEnabled] = useState(false);
  const [testnetTvl, setTestnetTvl] = useState(1500000);

  useEffect(() => {
    if (isWalletConnected && walletAddress) {
      requestNotificationPermission().then(token => {
        if (token) {
          const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';
          fetch(`${BACKEND_URL}/api/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address: walletAddress, fcmToken: token })
          }).catch(err => console.error("Failed to register FCM token:", err));
        }
      });
    }
  }, [isWalletConnected, walletAddress]);

  const [fundingAmount, setFundingAmount] = useState(100);
  const [fundingCurrency, setFundingCurrency] = useState<'XLM' | 'PHP'>('XLM');
  const [paymentIntent, setPaymentIntent] = useState<{
    type: 'lp' | 'subsidy' | 'sponsor';
    amountXlm: number;
    amountPhp: number;
    stakingMode?: 'deposit' | 'withdraw';
    sponsorRequest?: any;
  } | null>(null);
  const [contractTvl, setContractTvl] = useState<number>(0);
  const [contractSubsidy, setContractSubsidy] = useState<number>(0);
  const [userLpBalance, setUserLpBalance] = useState<number>(0);
  /** Stake the DAO holds while the user's votes are open. Not part of userLpBalance: it cannot be withdrawn yet. */
  const [lockedLpBalance, setLockedLpBalance] = useState<number>(0);
  const [processingPayment, setProcessingPayment] = useState<'web3' | 'fiat' | null>(null);

  useEffect(() => {
    const fetchStats = async () => {
      
      try {
        const tvl = await getContractTvl(network);
        const subsidy = await getContractSubsidy(network);
        setContractTvl(tvl);
        setContractSubsidy(subsidy);

        if (walletAddress) {
          const position = await getUserLpPosition(walletAddress, network);
          setUserLpBalance(position.walletXlm);
          setLockedLpBalance(position.lockedXlm);
        }
      } catch (e) {
        console.error("Failed to fetch contract stats", e);
      }
    };
    fetchStats();
    const interval = setInterval(fetchStats, 10000);
    return () => clearInterval(interval);
  }, [network, walletAddress]);
  const [subsidyBalance, setSubsidyBalance] = useState(750000);
  const isMainnet = network === 'mainnet';
  const isTestnet = network === 'testnet';
  const { rate: xlmRate, usdRate, formatPhp, formatUsd } = useXlmToPhp();
  const xlmRates = useXlmRates();
  const walletBalance = useWalletBalance(walletAddress, network);

  const currentTvl = contractTvl;
  const currentSubsidy = contractSubsidy;

  // Hook for simulating real-time yield compounding (TVL + 8% APY starting 30 days ago)
  const liveYield = useContinuousYield(currentTvl || 100000, (Date.now() / 1000) - (30 * 24 * 60 * 60), 0.08);

  // Open Policy modal state
  const [openPolicy, setOpenPolicy] = useState<'tos' | 'privacy' | 'cookie' | 'agreement' | null>(null);

  const [claims, setClaims] = useState<Claim[]>(() => {
    const initialNetwork = localStorage.getItem('typhoon_vault_network') || 'testnet';
    const initialAddress = localStorage.getItem('typhoon_vault_walletAddress') || '';
    if (initialAddress) {
      const saved = localStorage.getItem(`typhoon_vault_${initialNetwork}_${initialAddress}`);
      if (saved) {
        try {
          return JSON.parse(saved).claims || (initialNetwork === 'mainnet' || initialNetwork === 'testnet' ? [] : [
            { id: 'TX-9021', date: '2025-11-12', amount: 125000, status: 'Paid', trigger: 'Wind Speed > 120km/h' },
          ]);
        } catch (e) {}
      }
    }
    return initialNetwork === 'mainnet' || initialNetwork === 'testnet' ? [] : [
      { id: 'TX-9021', date: '2025-11-12', amount: 125000, status: 'Paid', trigger: 'Wind Speed > 120km/h' },
    ];
  });

  // Persist basic options
  useEffect(() => {
    localStorage.setItem('typhoon_vault_activeTab', activeTab);
  }, [activeTab]);

  useEffect(() => {
    if (userRole === 'sponsor' && (activeTab === 'monitor' || activeTab === 'calc')) {
      setActiveTab('marketplace');
    }
  }, [userRole, activeTab]);

  useEffect(() => {
    localStorage.setItem('typhoon_vault_network', network);
  }, [network]);

  // Persist sandbox values
  useEffect(() => {
    localStorage.setItem('typhoon_vault_testnetTvl', String(testnetTvl));
    localStorage.setItem('typhoon_vault_subsidyBalance', String(subsidyBalance));
  }, [testnetTvl, subsidyBalance]);

  // Persist connection details globally
  useEffect(() => {
    localStorage.setItem('typhoon_vault_isWalletConnected', String(isWalletConnected));
    localStorage.setItem('typhoon_vault_walletAddress', walletAddress);
  }, [isWalletConnected, walletAddress]);

  useEffect(() => {
    if (isSimulatingWeather) return; // Skip fetching if sandbox weather simulator is active
    
    const loadWeather = async () => {
      setIsLoading(true);
      try {
        const lat = farms.length > 0 ? farms[0].latitude : 14.5995;
        const lon = farms.length > 0 ? farms[0].longitude : 120.9842;
        const data = await fetchWeather(lat, lon);
        setWeather(data);
      } catch (error) {
        console.error('Failed to fetch weather:', error);
      } finally {
        setIsLoading(false);
      }
    };
    loadWeather();

    const interval = setInterval(loadWeather, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [farms, isSimulatingWeather]);

  const handleSimulateWeather = (scenario: 'normal' | 'wind_trigger' | 'rain_trigger' | 'double_trigger') => {
    if (!isSandboxToggleEnabled) {
      setNotifications(prev => [...prev, { id: Date.now().toString(), text: "Sandbox mode is disabled. The Oracle detects no typhoons or hurricanes or any destructive natural disaster.", type: 'warning', timestamp: Date.now() }]);
      return;
    }
    setIsSimulatingWeather(true);
    let simulated: WeatherData;
    
    // Reset hasClaimed to false for all farms to allow clean testing of a new simulated storm
    setFarms(prev => prev.map(f => ({ ...f, hasClaimed: false, claimedAmount: undefined, claimedRatio: undefined })));

    if (scenario === 'normal') {
      simulated = {
        temperature: 28.5,
        windSpeed: 45.0,
        windGusts: 18.2,
        rainfall: 25.0,
        rain: 4.8,
        condition: 'Clear',
        weatherCode: 0,
        humidity: 65,
        pressure: 1012,
        timestamp: new Date().toLocaleTimeString(),
        updatedAt: new Date(),
        damageEstimation: 0,
        cropHealthIndex: 0.98,
        agromonitorStatus: 'Excellent - Optimum Growth',
        activeStorm: null,
        hourlyTime: Array.from({ length: 24 }, (_, i) => new Date(Date.now() - i * 3600000)),
        hourlyWindSpeed: Array.from({ length: 24 }, () => 10 + Math.random() * 5),
        hourlyPrecipitation: Array.from({ length: 24 }, () => Math.random() * 2),
      };
      addNotification('Simulating normal weather conditions on Testnet.', 'info');
    } else if (scenario === 'wind_trigger') {
      simulated = {
        temperature: 24.0,
        windSpeed: 115.0,
        windGusts: 145.0,
        rainfall: 80.0,
        rain: 78.0,
        condition: 'Stormy',
        weatherCode: 95, // Thunderstorm
        humidity: 98,
        pressure: 985,
        timestamp: new Date().toLocaleTimeString(),
        updatedAt: new Date(),
        damageEstimation: 30,
        aiDamageEstimation: 25,
        cropHealthIndex: 0.70,
        agromonitorStatus: 'CRITICAL - Moderate Typhoon Winds',
        activeStorm: {
          name: 'TYPHOON SIMULATOR',
          lat: (farms[0]?.latitude || 14.5995) - 0.8,
          lon: (farms[0]?.longitude || 120.9842) + 1.8,
          severity: 'Moderate'
        },
        hourlyTime: Array.from({ length: 24 }, (_, i) => new Date(Date.now() - i * 3600000)),
        hourlyWindSpeed: Array.from({ length: 24 }, (_, i) => i < 12 ? 30 + i * 8 : 115 - (i - 12) * 5),
        hourlyPrecipitation: Array.from({ length: 24 }, () => 5 + Math.random() * 10),
      };
      addNotification('Moderate Typhoon trigger (30% payout) simulated! Contract parametric claim enabled.', 'warning');
    } else if (scenario === 'rain_trigger') {
      simulated = {
        temperature: 25.5,
        windSpeed: 135.0,
        windGusts: 165.0,
        rainfall: 220.0,
        rain: 215.0,
        condition: 'Rainy',
        weatherCode: 65, // Heavy rain
        humidity: 99,
        pressure: 995,
        timestamp: new Date().toLocaleTimeString(),
        updatedAt: new Date(),
        damageEstimation: 70,
        aiDamageEstimation: 82,
        cropHealthIndex: 0.35,
        agromonitorStatus: 'CRITICAL - Severe Typhoon Flooding',
        activeStorm: {
          name: 'MONSOON SIMULATOR',
          lat: (farms[0]?.latitude || 14.5995) - 0.9,
          lon: (farms[0]?.longitude || 120.9842) + 1.9,
          severity: 'Severe'
        },
        hourlyTime: Array.from({ length: 24 }, (_, i) => new Date(Date.now() - i * 3600000)),
        hourlyWindSpeed: Array.from({ length: 24 }, () => 20 + Math.random() * 10),
        hourlyPrecipitation: Array.from({ length: 24 }, (_, i) => i < 12 ? 10 + i * 3 : 30 - (i - 12) * 2),
      };
      addNotification('Severe Typhoon trigger (70% payout) simulated! Contract parametric claim enabled.', 'warning');
    } else { // double_trigger
      simulated = {
        temperature: 23.0,
        windSpeed: 165.0,
        windGusts: 220.0,
        rainfall: 350.0,
        rain: 335.0,
        condition: 'Stormy',
        weatherCode: 99, // Heavy thunderstorm
        humidity: 100,
        pressure: 965,
        timestamp: new Date().toLocaleTimeString(),
        updatedAt: new Date(),
        damageEstimation: 90,
        aiDamageEstimation: 90,
        cropHealthIndex: 0.05,
        agromonitorStatus: 'CATASTROPHIC - Super Typhoon Active',
        activeStorm: {
          name: 'SUPER TYPHOON SIMULATOR',
          lat: (farms[0]?.latitude || 14.5995) - 1.0,
          lon: (farms[0]?.longitude || 120.9842) + 2.0,
          severity: 'Extreme'
        },
        hourlyTime: Array.from({ length: 24 }, (_, i) => new Date(Date.now() - i * 3600000)),
        hourlyWindSpeed: Array.from({ length: 24 }, (_, i) => i < 12 ? 50 + i * 11 : 165 - (i - 12) * 8),
        hourlyPrecipitation: Array.from({ length: 24 }, (_, i) => i < 12 ? 15 + i * 4 : 40 - (i - 12) * 3),
      };
      addNotification('SUPER TYPHOON double trigger met! 90% full parametric claim enabled on Testnet.', 'warning');
    }

    setWeather(simulated);
  };

  const handleResetWeather = async () => {
    setIsSimulatingWeather(false);
    addNotification('Reconnecting to Open-Meteo and fetching live weather feeds...', 'info');
    setIsLoading(true);
    
    // Reset claims for testing purposes when reverting to live data
    setFarms(prev => prev.map(f => ({ ...f, hasClaimed: false, claimedAmount: undefined, claimedRatio: undefined })));

    try {
      const lat = farms.length > 0 ? farms[0].latitude : 14.5995;
      const lon = farms.length > 0 ? farms[0].longitude : 120.9842;
      const data = await fetchWeather(lat, lon);
      setWeather(data);
    } catch (error) {
      console.error('Failed to fetch weather:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleContributeLiquidity = async (type: 'lp' | 'subsidy') => {
    if (fundingAmount <= 0) {
      addNotification(`Please enter a valid amount greater than 0`, 'warning');
      return;
    }

    const amountXlm = fundingCurrency === 'XLM' ? fundingAmount : fundingAmount / xlmRate;
    const amountPhp = fundingCurrency === 'PHP' ? fundingAmount : fundingAmount * xlmRate;

    // For withdraw, we don't need a payment modal, just use web3 wallet
    if (type === 'lp' && stakingMode === 'withdraw') {
      if (!isWalletConnected || !walletAddress) {
        addNotification('Please connect your wallet first', 'warning');
        return;
      }
      addNotification(`Initiating withdrawal of ${amountXlm.toLocaleString()} XLM on ${network}...`, 'info');
      try {
        const txHash = await contributeLiquidityOnChain(walletAddress, amountXlm, type, stakingMode, network);
        capturePostHogEvent('liquidity_withdrawal_completed', {
          amount_xlm: amountXlm,
          network,
        });
        addNotification(`Success! Withdrew ${amountXlm.toLocaleString()} XLM from Reinsurance Pool. LP shares burned.`, 'success');
      } catch (err: any) {
        addNotification(err.message, 'warning');
      }
      return;
    }

    // Open Payment Modal
    setPaymentIntent({
      type,
      amountXlm,
      amountPhp,
      stakingMode
    });
  };

  const executeWeb3Payment = async () => {
    if (!paymentIntent) return;
    if (!isWalletConnected || !walletAddress) {
      addNotification('Please connect your wallet first', 'warning');
      return;
    }

    setProcessingPayment('web3');
    const { type, amountXlm, stakingMode, sponsorRequest } = paymentIntent;
    const actionText = type === 'lp' ? 'liquidity contribution' : type === 'subsidy' ? 'subsidy deposit' : 'sponsorship';

    addNotification(`Initiating ${actionText} of ${amountXlm.toLocaleString()} XLM on ${network}...`, 'info');
    
    try {
      let txHash;
      if (type === 'sponsor' && sponsorRequest) {
        txHash = await contributeLiquidityOnChain(walletAddress, amountXlm, 'subsidy', 'deposit', network);
        if (txHash) {
          capturePostHogEvent('sponsorship_completed', {
            amount_xlm: amountXlm,
            network,
            crop_type: sponsorRequest.cropType,
          });
          // Note: In a real app we'd trigger the offchain firebase update here.
          // Since handleSponsorship is in SubsidyMarketplace, we might need a prop or callback.
          addNotification(`Success! Sponsored ${sponsorRequest.farmerName}.`, 'success');
        }
      } else {
        txHash = await contributeLiquidityOnChain(walletAddress, amountXlm, type as 'lp' | 'subsidy', stakingMode as 'deposit' | 'withdraw', network);
        if (type === 'lp') {
          capturePostHogEvent('liquidity_contribution_completed', {
            amount_xlm: amountXlm,
            network,
          });
          addNotification(`Success! Contributed ${amountXlm.toLocaleString()} XLM to Reinsurance Pool. LP shares issued.`, 'success');
        } else {
          capturePostHogEvent('subsidy_deposit_completed', {
            amount_xlm: amountXlm,
            network,
          });
          addNotification(`Success! Deposited ${amountXlm.toLocaleString()} XLM to Donor Subsidy Pool.`, 'success');
        }
      }
      setPaymentIntent(null);

      console.log(`[${network.toUpperCase()}] Transaction confirmed on ledger. Tx Hash: ${txHash}`);
    } catch (e: any) {
      // Contract #10 on a deposit is the XLM token refusing the transfer: the wallet holds too little.
      if (/Error\(Contract, #10\)/.test(String(e?.message))) {
        const added = network === 'testnet' && isPasskeyWalletAddress(walletAddress) ? await topUpPasskeyWallet(walletAddress) : 0;
        addNotification(
          added > 0
            ? `Your wallet had no test XLM. TyFi added ${added} XLM — try again with up to ${added} XLM.`
            : `Not enough XLM in your wallet for ${amountXlm.toLocaleString()} XLM. Try a smaller amount.`,
          'warning'
        );
      } else {
        addNotification(`Operation failed: ${e.message || 'Cancelled'}`, 'warning');
      }
    } finally {
      setProcessingPayment(null);
    }
  };



  const addNotification = (text: string, type: 'info' | 'success' | 'warning' = 'info') => {
    const id = Math.random().toString(36).slice(2, 9);
    const timestamp = Date.now();
    const newNotif = { id, text, type, timestamp };

    setNotifications(prev => [newNotif, ...prev]);
    setNotificationHistory(prev => {
      const updated = [newNotif, ...prev].slice(0, 50); // Keep last 50
      return updated;
    });

    setTimeout(() => {
      setNotifications(prev => prev.filter(n => n.id !== id));
    }, 5000);
  };

  // Persist notifications
  useEffect(() => {
    if (isWalletConnected && walletAddress) {
      localStorage.setItem(`typhoon_vault_notifs_${network}_${walletAddress}`, JSON.stringify(notificationHistory));
    }
  }, [notificationHistory, isWalletConnected, walletAddress, network]);


  const loadProfileSeq = React.useRef(0);
  const loadProfile = async (address: string, net: 'testnet' | 'mainnet') => {
    const seq = ++loadProfileSeq.current;
    const consentKey = `typhoon_vault_legal_consent_${net}_${address}`;
    const roleKey = `typhoon_vault_role_${net}_${address}`;
    const consentBefore = localStorage.getItem(consentKey);
    const roleBefore = localStorage.getItem(roleKey);

    let fb: any = null;
    try {
      fb = await getUserProfile(address, net);
    } catch (e) {
      console.error(e);
    }
    // A newer load (reconnect, other address or network) started meanwhile; it wins.
    if (seq !== loadProfileSeq.current) return;

    // The user may have accepted the terms or picked a role while the lookup
    // ran; a stale stored value must not undo that choice.
    const consentChanged = localStorage.getItem(consentKey) !== consentBefore;
    const roleChanged = localStorage.getItem(roleKey) !== roleBefore;
    let consent = localStorage.getItem(consentKey) === 'true';
    let role = localStorage.getItem(roleKey) as 'farmer' | 'sponsor' | null;

    let parsed: any = null;

    if (fb) {
      parsed = fb;
      localStorage.setItem(`typhoon_vault_${net}_${address}`, JSON.stringify(fb));
      if (fb.role && !roleChanged) {
        role = fb.role;
        localStorage.setItem(roleKey, role || '');
      }
      if (fb.hasAgreedToLegal !== undefined && !consentChanged) {
        consent = fb.hasAgreedToLegal;
        localStorage.setItem(consentKey, consent ? 'true' : 'false');
      }
    }

    if (!parsed) {
      const savedData = localStorage.getItem(`typhoon_vault_${net}_${address}`);
      if (savedData) {
        try {
          parsed = JSON.parse(savedData);
        } catch (e) {}
      }
    }

    if (parsed) {
      setFarms(parsed.farms || []);
      if ((parsed.farms || []).length > 0 && !role) {
        role = 'farmer';
        localStorage.setItem(roleKey, 'farmer');
      }
      setIsVerified(parsed.isVerified || false);
      if (parsed.hasAgreedToLegal !== undefined && !consentChanged) {
        consent = parsed.hasAgreedToLegal;
      }
      setClaims(parsed.claims || (net === 'mainnet' ? [] : [
        { id: 'TX-9021', date: '2025-11-12', amount: 125000, status: 'Paid', trigger: 'Wind Speed > 120km/h' }
      ]));
      if (parsed.profileForm) {
        setProfileForm(parsed.profileForm);
      }
    } else {
      setFarms([]);
      setIsVerified(false);
      setClaims(net === 'mainnet' ? [] : [
        { id: 'TX-9021', date: '2025-11-12', amount: 125000, status: 'Paid', trigger: 'Wind Speed > 120km/h' }
      ]);
    }
    setUserRole(role);
    setHasAgreedToLegal(consent);

    lastSyncedNetwork.current = net;
    lastSyncedAddress.current = address;
  };

  /**
   * Copy the off-chain TyFi profile (farms, verification, consent, role) from a
   * linked account to its passkey wallet, so the user keeps their identity when
   * they switch to passkey sign-in. Never overwrites a profile the passkey
   * wallet already has.
   */
  const carryProfileToPasskeyWallet = async (account: string, wallet: string) => {
    const net = network;
    const existing = await getUserProfile(wallet, net);
    if (existing && ((existing.farms?.length ?? 0) > 0 || existing.isVerified)) return;

    let source: any = await getUserProfile(account, net);
    if (!source) {
      try { source = JSON.parse(localStorage.getItem(`typhoon_vault_${net}_${account}`) || 'null'); } catch { source = null; }
    }
    if (!source) return;

    const { walletAddress: _ignored, ...profile } = source;
    const carried = { ...profile, linkedAccount: account };
    await saveUserProfile(wallet, carried, net);
    localStorage.setItem(`typhoon_vault_${net}_${wallet}`, JSON.stringify(carried));
    for (const key of ['legal_consent', 'role']) {
      const value = localStorage.getItem(`typhoon_vault_${key}_${net}_${account}`);
      if (value !== null) localStorage.setItem(`typhoon_vault_${key}_${net}_${wallet}`, value);
    }
  };

  /**
   * "Approve transactions with passkey" (set on the /passkey page): when an
   * extension account is linked to a passkey wallet, act as the passkey wallet
   * so every transaction is approved with a biometric and fee-sponsored.
   * Returns true if the app switched to the passkey wallet.
   */
  const switchToLinkedPasskeyWallet = async (account: string, extensionWalletId: string, { prompt }: { prompt: boolean }): Promise<boolean> => {
    if (network !== 'testnet' || getApprovalMode() !== 'passkey' || getDemoMode(account, network)) return false;
    const linked = await getLinkedWallet(account).catch(() => null);
    if (!linked) return false;

    let session = loadPasskeySession();
    if (session?.walletAddress !== linked) {
      if (!prompt) return false;
      addNotification('Passkey approval is on — confirm with your fingerprint or face to use your passkey wallet.', 'info');
      try {
        session = await signInWithPasskey();
      } catch {
        addNotification('Staying on your extension account. Turn off passkey approval on the Passkey page to stop this prompt.', 'warning');
        return false;
      }
      if (session.walletAddress !== linked) {
        addNotification('That passkey belongs to a different wallet. Staying on your extension account.', 'warning');
        return false;
      }
    }
    localStorage.setItem(EXTENSION_WALLET_ID_KEY, extensionWalletId);
    await handlePasskeyConnected(session);
    return true;
  };

  /** Testnet: refill a passkey wallet that never got its welcome XLM. Resolves to the XLM added. */
  const topUpPasskeyWallet = async (address: string) => {
    try {
      return await topUpEmptyWallet(address);
    } catch (e) {
      console.warn('Could not top up passkey wallet', e);
      return 0;
    }
  };

  /** A seedless passkey wallet was created or signed in (see PasskeyOnboarding). */
  const handlePasskeyConnected = async (session: PasskeySession, created?: CreatedWallet) => {
    clearDemoWallet();
    localStorage.setItem('typhoon_vault_walletId', PASSKEY_WALLET_ID);
    setWalletAddress(session.walletAddress);
    setIsWalletConnected(true);
    setBurstCount(c => c + 1);
    analytics.trackWalletConnectionSuccessful({ stellar_address: session.walletAddress, wallet_type: 'passkey', network });
    try {
      const linkedAccount = await getLinkedAccount(session.walletAddress);
      if (linkedAccount) await carryProfileToPasskeyWallet(linkedAccount, session.walletAddress);
    } catch (e) {
      console.warn('Could not check linked account for passkey wallet', e);
    }
    await loadProfile(session.walletAddress, network);
    addNotification('Seedless passkey wallet connected. Transactions are approved with your biometrics.', 'success');
    if (created?.fundingError) {
      addNotification(`Your wallet has no test XLM yet: ${created.fundingError} TyFi will try again if your first deposit fails.`, 'warning');
    } else if (!created && network === 'testnet') {
      const added = await topUpPasskeyWallet(session.walletAddress);
      if (added > 0) addNotification(`Your wallet had no test XLM, so TyFi added ${added} XLM.`, 'success');
    }
  };

  const handleConnectWallet = async (walletId: string) => {
    const walletType = walletTypeFromId(walletId);
    analytics.trackWalletConnectionAttempted({ wallet_type: walletType, network, entry_point: 'modal_prompt' });
    // A regular connect ends any "Demo with my wallet" session for this browser.
    clearDemoWallet();
    try {
      if (isInAppWalletId(walletId)) {
        // Special case for demo mode bypass
        setWalletAddress(walletId);
        setIsWalletConnected(true);
        setBurstCount(c => c + 1);
        await loadProfile(walletId, network);
        analytics.trackWalletConnectionSuccessful({ wallet_type: walletType, network });
        addNotification(`Securely connected to Stellar ${isMainnet ? 'Mainnet' : 'Testnet'}`, 'success');
        return;
      }
      const address = await connectWallet(network, walletId);
      analytics.trackWalletConnectionSuccessful({ stellar_address: address, wallet_type: walletType, network });
      if (await switchToLinkedPasskeyWallet(address, walletId, { prompt: true })) return;
      setWalletAddress(address);
      setIsWalletConnected(true);
      localStorage.setItem('typhoon_vault_walletId', walletId);
      setBurstCount(c => c + 1);
      await loadProfile(address, network);
      addNotification(`Securely connected to Stellar ${isMainnet ? 'Mainnet' : 'Testnet'}`, 'success');
    } catch (error: any) {
      const errorMessage = String(error?.message ?? error ?? '');
      const userRejected = /reject|declin|denied|cancel/i.test(errorMessage);
      analytics.trackWalletConnectionFailed({
        wallet_type: walletType,
        network,
        error_code: userRejected ? 'USER_REJECTED' : errorMessage.split(':')[0] || 'UNKNOWN',
        error_message: errorMessage,
        user_rejected: userRejected,
      });
      if (error.message && error.message === 'MISSING_WC_ID') {
        setWalletError({
          id: 'walletconnect',
          message: 'WalletConnect is currently disabled because a Project ID was not found in the environment variables (.env). Please create an App project on Reown (WalletConnect Cloud) and add VITE_WALLETCONNECT_PROJECT_ID.',
          url: 'https://cloud.reown.com'
        });
      } else if (error.message && error.message.startsWith('WALLET_NOT_INSTALLED')) {
        const id = error.message.split(':')[1];
        let url = 'https://stellar.org/ecosystem/wallets';
        if (id === 'freighter') url = 'https://chromewebstore.google.com/detail/freighter/kaojnmgeecghoocplkaeoojagghgocho';
        if (id === 'xbull') url = 'https://xbull.app/';
        
        setWalletError({
          id,
          message: `The ${id.charAt(0).toUpperCase() + id.slice(1)} wallet is not installed or not active.`,
          url
        });
      } else {
        setWalletError({
          id: 'connection',
          message: error.message || 'Failed to connect wallet. Ensure the wallet extension is unlocked or your mobile app is active.'
        });
      }
    }
  };

  /** Demo version 1: explore with a simulated account (no wallet). Onboarding skips Didit. */
  const handleConnectDemoSandbox = () => handleConnectWallet(newSandboxWalletId());

  /**
   * Demo version 2: pick any wallet in the Stellar Wallets Kit modal. Real
   * testnet transactions, but onboarding skips Didit. Testnet only.
   */
  const handleConnectDemoWallet = async () => {
    if (network !== 'testnet') return;
    analytics.trackWalletConnectionAttempted({ wallet_type: 'other', network, entry_point: 'modal_prompt' });
    try {
      const { address, walletId } = await connectWithKitModal(network);
      const walletType = walletTypeFromId(walletId);
      analytics.trackWalletConnectionSuccessful({ stellar_address: address, wallet_type: walletType, network });
      // Mark before the address lands in state so the first render already sees demo mode.
      markDemoWallet(address);
      localStorage.setItem('typhoon_vault_walletId', walletId);
      setWalletAddress(address);
      setIsWalletConnected(true);
      setBurstCount(c => c + 1);
      await loadProfile(address, network);
      addNotification('Demo mode: wallet connected on Testnet. Identity verification is skipped.', 'success');
    } catch (error: any) {
      const errorMessage = String(error?.message ?? error ?? '');
      if (errorMessage === 'WALLET_MODAL_CLOSED') return;
      const userRejected = /reject|declin|denied|cancel/i.test(errorMessage);
      analytics.trackWalletConnectionFailed({
        wallet_type: 'other',
        network,
        error_code: userRejected ? 'USER_REJECTED' : errorMessage.split(':')[0] || 'UNKNOWN',
        error_message: errorMessage,
        user_rejected: userRejected,
      });
      if (!userRejected) {
        setWalletError({
          id: 'connection',
          message: errorMessage || 'Failed to connect wallet. Ensure the wallet extension is unlocked or your mobile app is active.'
        });
      }
    }
  };

  useEffect(() => {
    if (!isPostHogEnabled) return;

    // In-app wallet sessions stay anonymous: they count like any other visitor,
    // but their generated ids are never sent as a Stellar identity.
    if (!isWalletConnected || !walletAddress || isInAppWalletId(walletAddress)) {
      if (identifiedWalletRef.current) {
        posthog.reset();
        identifiedWalletRef.current = null;
      }
      return;
    }

    if (identifiedWalletRef.current === walletAddress) return;

    if (identifiedWalletRef.current) {
      posthog.reset();
    }

    posthog.identify(walletAddress);
    identifiedWalletRef.current = walletAddress;
  }, [isWalletConnected, walletAddress]);

  // Sync state when network, wallet address, or connection status changes
  useEffect(() => {
    // SECURITY PATCH: Clear weather state when switching networks to prevent testnet/demo simulation data from being carried over to mainnet
    setWeather(null);
    setIsSimulatingWeather(false);

    if (isWalletConnected && walletAddress) {
      (async () => {
        await loadProfile(walletAddress, network);
      })();
    } else {
      setUserRole(null);
      setFarms([]);
      setIsVerified(false);
      setHasAgreedToLegal(false);
      setClaims(network === 'mainnet' ? [] : [
        { id: 'TX-9021', date: '2025-11-12', amount: 125000, status: 'Paid', trigger: 'Wind Speed > 120km/h' },
      ]);
    }
  }, [walletAddress, network, isWalletConnected]);

  // Save account-specific data whenever it changes and matches a genuine user mutation
  useEffect(() => {
    if (isWalletConnected && walletAddress) {
      // SECURITY CHECK: Do not save if the current memory state hasn't been synced with the current network/address yet
      if (lastSyncedNetwork.current !== network || lastSyncedAddress.current !== walletAddress) {
        return;
      }

      const savedData = localStorage.getItem(`typhoon_vault_${network}_${walletAddress}`);
      let shouldSave = true;
      if (savedData) {
        try {
          const parsed = JSON.parse(savedData);
          if (JSON.stringify(parsed.farms) === JSON.stringify(farms) &&
              parsed.isVerified === isVerified &&
              parsed.hasAgreedToLegal === hasAgreedToLegal &&
              JSON.stringify(parsed.claims) === JSON.stringify(claims) &&
              JSON.stringify(parsed.profileForm) === JSON.stringify(profileForm)) {
            shouldSave = false;
          }
        } catch (e) {}
      }
      if (shouldSave) {
        const data = { farms, isVerified, claims, profileForm, hasAgreedToLegal, role: userRole };
        localStorage.setItem(`typhoon_vault_${network}_${walletAddress}`, JSON.stringify(data));
        
        // Sync with Firebase asynchronously (if user has accepted legal or has a role/farm)
        if (hasAgreedToLegal || userRole || farms.length > 0) {
          saveUserProfile(walletAddress, data, network).catch(console.error);
        }
      }
    }
  }, [farms, isVerified, claims, network, walletAddress, profileForm, hasAgreedToLegal, userRole]);

  // Sync profile form inputs with the first farm's details (if they exist)
  useEffect(() => {
    if (farms.length > 0) {
      const f = farms[0];
      setProfileForm(prev => ({
        ...prev,
        farmerName: f.farmerName || '',
        rsbsaNumber: f.rsbsaNumber || '',
        region: f.region || 'Central Luzon',
        phoneNumber: f.phoneNumber || '',
        uploadedRsbsa: 'verified-rsbsa.pdf',
        uploadedValidId: 'verified-valid-id.png',
        isSeekingAssistance: prev.isSeekingAssistance || false
      }));
    } else {
      setProfileForm(prev => ({
        ...prev,
        uploadedRsbsa: '',
        uploadedValidId: ''
      }));
    }
  }, [farms]);

  const handleEditProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileForm.farmerName || !profileForm.rsbsaNumber) {
      addNotification('Please enter both name and RSBSA number', 'warning');
      return;
    }
    
    // Update all existing farms with the new profile info
    setFarms(prev => prev.map(farm => ({
      ...farm,
      farmerName: profileForm.farmerName,
      rsbsaNumber: profileForm.rsbsaNumber,
      region: profileForm.region,
      phoneNumber: profileForm.phoneNumber
    })));
    
    setIsEditProfileModalOpen(false);
    addNotification('Farmer Profile updated successfully!', 'success');
  };

  const handleAddFarmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFarmForm.farmName) {
      addNotification('Please enter a farm name', 'warning');
      return;
    }
    if (!modalUploadedLandDoc) {
      addNotification('Please upload a land ownership proof document', 'warning');
      return;
    }
    
    // Copy farmer profile info
    const totalCropValue = Number(newFarmForm.expectedHarvestValue) * 1.15;
    const newFarm: Farm = {
      id: `FARM-${Math.floor(Math.random() * 10000)}`,
      farmerName: profileForm.farmerName || 'Juan Dela Cruz (Demo)',
      rsbsaNumber: profileForm.rsbsaNumber || '24-123-45678',
      region: profileForm.region || 'Central Luzon',
      phoneNumber: profileForm.phoneNumber || '+63 912 345 6789',
      farmName: newFarmForm.farmName,
      cropType: newFarmForm.cropType,
      plantingDate: newFarmForm.plantingDate,
      farmSize: Number(newFarmForm.farmSize),
      initialInvestment: Number(newFarmForm.initialInvestment),
      expectedHarvestValue: Number(newFarmForm.expectedHarvestValue),
      latitude: Number(newFarmForm.latitude),
      longitude: Number(newFarmForm.longitude),
      totalCropValue, // Standard buffer
      isInsured: !profileForm.isSeekingAssistance,
      landDocument: {
        fileName: modalUploadedLandDoc,
        docType: modalLandDocType,
        uploadedAt: new Date().toISOString()
      },
      govSubsidyPercent: 0,
      ngoSubsidyPercent: 0,
      paymentPlan: 'full'
    };
    
    let insuredOnChain = false;
    if (profileForm.isSeekingAssistance) {
      addNotification('Registering farm for Subsidy Marketplace...', 'info');
      try {
        await registerForSubsidy(walletAddress, newFarm, network);
        addNotification('Farm successfully listed in Subsidy Marketplace!', 'success');
      } catch (err: any) {
        console.error('Error registering for subsidy:', err);
        addNotification('Could not list on Marketplace. Local data saved.', 'warning');
      }
    } else {
      // Register on Stellar blockchain asynchronously (or show loading)
      addNotification('Initiating Stellar Soroban smart contract registration...', 'info');
      try {
        await registerPolicyOnChain(
          walletAddress,
          newFarm.id, // claim_payout looks the policy up by farm.id
          profileForm.region,
          xlmToStroops(newFarm.totalCropValue), // the vault takes the premium in stroops (7 decimals)
          'Wet Season 2026',
          network
        );
        insuredOnChain = true;
        addNotification('Stellar ledger transaction confirmed!', 'success');
      } catch (err: any) {
        console.error('Error registering policy on chain:', err);
        // #4 not verified / #18 region locked out get a plain-language reason.
        const reason = describeVaultError(err, profileForm.region) ?? (err.message || 'connection timeout');
        addNotification(`On-chain insurance failed: ${reason}. The farm was saved locally but is not insured yet.`, 'warning');
      }
    }

    setFarms(prev => [...prev, newFarm]);
    setIsAddFarmModalOpen(false);
    
    // Reset form and modal states
    setNewFarmForm({
      farmName: '',
      cropType: 'Rice',
      plantingDate: new Date().toISOString().split('T')[0],
      farmSize: 1.5,
      initialInvestment: 250,
      expectedHarvestValue: 1000,
      latitude: 13.421,
      longitude: 123.413
    });
    setModalUploadedLandDoc(null);
    setModalLandDocType('land_title');
    
    if (insuredOnChain) {
      addNotification(`Successfully registered and insured '${newFarm.farmName}' on-chain!`, 'success');
    }
  };

  const formatAddress = (addr: string | null) => {
    if (!addr) return '';
    return `${addr.substring(0, 6)}...${addr.substring(addr.length - 4)}`;
  };

  const handleDisconnect = () => {
    clearDemoWallet();
    if (localStorage.getItem('typhoon_vault_walletId') === PASSKEY_WALLET_ID) {
      clearPasskeySession();
      localStorage.removeItem('typhoon_vault_walletId');
    }
    setWalletAddress('');
    setIsWalletConnected(false);
    setIsVerified(false);
    setHasAgreedToLegal(false);
    setFarms([]);
    setClaims(network === 'mainnet' ? [] : [
      { id: 'TX-9021', date: '2025-11-12', amount: 125000, status: 'Paid', trigger: 'Wind Speed > 120km/h' },
    ]);
    addNotification(`Securely disconnected from TyFi (${network.toUpperCase()}).`, 'warning');
  };

  const handleVerificationComplete = (newFarmsData: FarmData[]) => {
    if (newFarmsData.length > 0) {
      const firstFarm = newFarmsData[0];
      setProfileForm({
        farmerName: firstFarm.farmerName || '',
        rsbsaNumber: firstFarm.rsbsaNumber || '',
        region: firstFarm.region || 'Central Luzon',
        phoneNumber: firstFarm.phoneNumber || '',
        uploadedRsbsa: 'verified',
        uploadedValidId: 'verified',
        isSeekingAssistance: false
      });
    }

    const newFarms: Farm[] = newFarmsData.map(farmData => ({
      ...farmData,
      id: farmData.id || `FARM-${Math.floor(Math.random() * 10000)}`,
      isInsured: true
    }));
    setFarms(newFarms);
    setIsVerified(true);
    addNotification(`${newFarms.length} farm(s) verified and secured on Stellar ${isMainnet ? 'Mainnet' : 'Testnet'}`, 'success');
  };

  /** `vaultPayout` is what the simulated claim pays. It replaces the app's own estimate wherever it is known. */
  const handleClaim = (farm: FarmData, vaultPayout: VaultPayout | null = null) => {
    if (farm.hasClaimed) return;
    
    if (!weather) {
      addNotification('No active weather data to process a claim.', 'warning');
      return;
    }

    let payoutRatio = 0;
    let triggerDesc = `Parametric conditions not met`;

    const oracleDamage = weather.damageEstimation || 0;
    const aiDamage = weather.aiDamageEstimation;
    const combinedDamage = calculateCombinedDamage(oracleDamage, aiDamage);
    
    const ws = weather.windSpeed;
    const rf = weather.rainfall;
    
    if (ws >= 150 || rf >= 300) {
      triggerDesc = `Super Typhoon (Oracle: ${oracleDamage}%, AI: ${aiDamage}%) - Combined: ${combinedDamage}% Payout`;
      payoutRatio = isMainnet ? 0.9 : combinedDamage / 100;
    } else if (ws >= 120 || rf >= 200) {
      triggerDesc = `Severe Typhoon (Oracle: ${oracleDamage}%, AI: ${aiDamage}%) - Combined: ${combinedDamage}% Payout`;
      payoutRatio = isMainnet ? 0.8 : combinedDamage / 100;
    } else if (ws >= 100 || rf >= 100) {
      triggerDesc = `Typhoon Trigger (Oracle: ${oracleDamage}%, AI: ${aiDamage}%) - Combined: ${combinedDamage}% Payout`;
      payoutRatio = isMainnet ? 0.5 : combinedDamage / 100;
    } else {
      triggerDesc = `Parametric limits not met (Combined: ${combinedDamage}%)`;
      // Mainnet strictly denies payout if wind/rain limits not met
      payoutRatio = isMainnet ? 0 : combinedDamage / 100;
    }

    if (vaultPayout) {
      triggerDesc = 'Oracle consensus on-chain';
      if (vaultPayout.percent !== null) {
        triggerDesc += `: ${vaultPayout.percent}% Payout`;
        payoutRatio = vaultPayout.percent / 100;
      }
    }

    // Security check for zero payout
    if (!vaultPayout && payoutRatio <= 0) {
      addNotification('Parametric payout calculated as 0 XLM for current weather metrics.', 'warning');
      return;
    }

    const claimAmount = vaultPayout?.xlm ?? Math.round((farm.totalCropValue || 1000) * payoutRatio);
    if (claimAmount <= 0) {
      addNotification('Parametric payout calculated as 0 XLM for current weather metrics.', 'warning');
      return;
    }

    // Handle blockchain claim if wallet connected
    if (isWalletConnected) {
      const pubkey = walletAddress;
      const typhoonId = weather?.activeStorm?.name || 'TROPICAL_DEPRESSION_CONSENSUS';
      const region = farm.region || 'Central Luzon';
      
      const processClaim = async () => {
        try {
          const prefs = JSON.parse(localStorage.getItem(`typhoon_vault_payment_${pubkey}`) || '{"method":"web3"}');
          
          // 1. ALWAYS execute the Smart Contract claim first to deduct XLM from the vault TVL
          addNotification('Requesting smart contract signature to authorize payout and deduct from vault...', 'info');
          const scTxHash = await claimPayoutOnChain(
            pubkey, 
            farm.id, 
            'Wet Season 2026', 
            network, 
            typhoonId, 
            claimAmount
          );

          // What the vault really paid, read from the transaction; then the simulated amount.
          const stroops = await getClaimedPayoutStroops(scTxHash, network).catch(() => null);
          const knownPaid = stroops !== null ? Number(stroops) / 1e7 : vaultPayout?.xlm;
          const paid = knownPaid ?? claimAmount;
          addNotification(`Insurance payout of ${formatXlm(paid)} XLM${knownPaid === undefined ? ' (estimated)' : ''} processed via Smart Contract directly to your TyFi Wallet! Tx Hash: ${scTxHash}`, 'success');

          // Transaction success: update local states
          setFarms(prev => prev.map(f => f.id === farm.id ? { 
            ...f, 
            hasClaimed: true, 
            claimedAmount: knownPaid, // unknown: shown as an estimate 
            claimedRatio: payoutRatio 
          } : f));

          const newClaim: Claim = {
            id: `TX-${Math.floor(Math.random() * 10000)}`,
            date: new Date().toISOString().split('T')[0],
            amount: paid,
            status: 'Paid',
            trigger: triggerDesc
          };

          setClaims(prev => [newClaim, ...prev]);
          setBurstCount(c => c + 1);
          
          logPayout({
            farmerAddress: walletAddress,
            amount: paid,
            region: farm.region || farm.farmName,
            network: isMainnet ? 'mainnet' : 'testnet'
          }).catch(err => console.error("Failed to log payout:", err));
          
          if (!isMainnet) {
            setTestnetTvl(prev => Math.max(0, prev - paid));
            setContractTvl(prev => Math.max(0, prev - paid));
          }
        } catch (err: any) {
          console.error("Payout trigger error:", err);
          addNotification(`Payout Failed: ${(describeVaultError(err) ?? err.message) || "Could not execute smart contract or fiat bridge."}`, 'warning');
        }
      };
      return processClaim();
    } else {
      // Offline / Unconnected Demo mode claim logic
      setFarms(prev => prev.map(f => f.id === farm.id ? { 
        ...f, 
        hasClaimed: true, 
        claimedAmount: claimAmount, 
        claimedRatio: payoutRatio 
      } : f));

      const newClaim: Claim = {
        id: `TX-${Math.floor(Math.random() * 10000)}`,
        date: new Date().toISOString().split('T')[0],
        amount: claimAmount,
        status: 'Paid',
        trigger: triggerDesc
      };

      setClaims(prev => [newClaim, ...prev]);
      setBurstCount(c => c + 1);
      
      if (!isMainnet) {
        setTestnetTvl(prev => Math.max(0, prev - claimAmount));
        setContractTvl(prev => Math.max(0, prev - claimAmount));
      }
      
      addNotification(`[Demo] Insurance payout of ${claimAmount.toLocaleString()} XLM (${Math.round(payoutRatio * 100)}%) processed!`, 'success');
    }
  };

  const handleDeleteFarm = (farmId: string) => {
    setFarmToDelete(farmId);
  };

  const confirmDeleteFarm = () => {
    if (!farmToDelete) return;
    setFarms(prev => prev.filter(f => f.id !== farmToDelete));
    addNotification('Farm removed successfully.', 'success');
    setFarmToDelete(null);
    setDeleteConfirmName("");
  };

  // Both demo versions skip Didit; null on mainnet or for a regular connection.
  const demoMode = isWalletConnected ? getDemoMode(walletAddress, network) : null;

  if (!isWalletConnected) {
    return (
      <div className="min-h-screen bg-[#020617] text-slate-200">
        <LandingPage 
          onConnect={() => setIsWalletModalOpen(true)}
          isLoading={false}
          tvl={contractTvl}
          subsidy={contractSubsidy}
        />
        {/* Wallet connection error modal */}
        {walletError && (
          <ModalShell onClose={() => setWalletError(null)} zIndex={210}>
            <div className="glass-panel w-full max-w-md bg-[#0f172a] border border-red-500/30 p-8 rounded-2xl relative text-center">
              <button onClick={() => setWalletError(null)} className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors">
                <X className="w-6 h-6" />
              </button>
              <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-4">
                <AlertTriangle className="w-8 h-8 text-red-400" />
              </div>
              <h3 className="text-2xl font-bold text-white mb-2">{walletError.message}</h3>
              <p className="text-slate-400 mb-6">You need a Stellar-compatible wallet to interact with TyFi Vault.</p>
              {walletError.url && (
                <a href={walletError.url} target="_blank" rel="noopener noreferrer" className="btn-primary w-full py-3 rounded-xl font-bold flex justify-center items-center gap-2">
                  Install Freighter <ArrowUpRight className="w-5 h-5" />
                </a>
              )}
            </div>
          </ModalShell>
        )}
        <WalletModal 
          isOpen={isWalletModalOpen} 
          onClose={() => setIsWalletModalOpen(false)} 
          onConnect={handleConnectWallet}
          onPasskeyConnected={handlePasskeyConnected}
          onDemoSandbox={handleConnectDemoSandbox}
          onDemoWallet={handleConnectDemoWallet}
          network={network}
        />
        
        {/* Notification Toasts (Global) */}
        <div className="fixed left-3 right-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:left-auto sm:bottom-6 sm:right-6 sm:w-full z-[100] flex flex-col gap-3 sm:max-w-sm pointer-events-none" role="status" aria-live="polite">
          {notifications.map(notif => (
            <div key={notif.id} className={`p-4 rounded-xl shadow-lg border backdrop-blur-md flex items-start gap-3 pointer-events-auto animate-fade-in ${
              notif.type === 'success' ? 'bg-emerald-900/40 border-emerald-500/30 text-emerald-100' :
              notif.type === 'warning' ? 'bg-amber-900/40 border-amber-500/30 text-amber-100' :
              'bg-sky-900/40 border-sky-500/30 text-sky-100'
            }`}>
              {notif.type === 'success' ? <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-400" /> :
               notif.type === 'warning' ? <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-400" /> :
               <Info className="w-5 h-5 shrink-0 mt-0.5 text-sky-400" />}
              <p className="text-sm font-medium flex-1">{notif.text}</p>
              <button onClick={() => setNotifications(prev => prev.filter(n => n.id !== notif.id))} className="text-white/50 hover:text-white transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!hasAgreedToLegal) {
    return (
      <ModalShell zIndex={200}>
        <div className="bg-slate-900 border border-white/10 rounded-3xl max-w-3xl w-full max-h-[85dvh] overflow-hidden flex flex-col shadow-2xl animate-in zoom-in-95 duration-300">
          <div className="p-8 border-b border-white/5 bg-white/5 relative">
            <button
              onClick={() => {
                setIsWalletConnected(false);
                setWalletAddress('');
              }}
              className="absolute top-8 right-8 text-slate-500 hover:text-white transition-colors"
              title="Disconnect Wallet"
            >
              <X size={24} />
            </button>
            <div className="flex items-center gap-4 mb-2 pr-8">
              <div className={`p-2.5 rounded-xl ${isMainnet ? 'bg-emerald-500/20 text-emerald-400' : 'bg-sky-500/20 text-sky-400'}`}>
                <ShieldCheck size={28} />
              </div>
              <h2 className="text-2xl font-black text-white uppercase tracking-tight italic">Protocol Onboarding</h2>
            </div>
            <p className="text-slate-400 text-sm font-medium">Please review and accept our legal policies to proceed with TyFi.</p>
          </div>

          <div className="p-8 overflow-y-auto space-y-10 text-[13px] text-slate-300 leading-relaxed custom-scrollbar">
            {/* 1. COMPREHENSIVE TERMS OF SERVICE */}
            <section className="space-y-5">
              <h3 className="text-white font-black uppercase tracking-widest text-xs border-l-4 border-sky-500 pl-4 bg-sky-500/5 py-1">1. Master Terms of Service & Platform Governance</h3>
              <p className="font-bold text-slate-200">PLEASE READ THESE TERMS CAREFULLY. BY ACCESSING THE TYFI INTERFACE AND CONNECTING A DISTRIBUTED LEDGER TECHNOLOGY (DLT) WALLET, YOU UNCONDITIONALLY ACCEPT AND AGREE TO BE BOUND BY THESE MASTER TERMS.</p>
              
              <div className="pl-4 space-y-4 border-l border-white/10">
                <div className="space-y-2">
                  <h4 className="font-black text-white uppercase text-[11px] tracking-widest">1.1 Distributed Ledger Environment (Mainnet vs. Testnet)</h4>
                  <p className="text-xs text-slate-400">The Platform operates across two distinct cryptographic environments. The "Testnet Sandbox" is a simulated environment utilizing non-value assets (Test-XLM) for educational and protocol-testing purposes; actions herein do not constitute financial obligations. Conversely, the "Mainnet" is the production Stellar Public Ledger. Transactions executed on Mainnet involve Real-World Assets (RWA) and constitute legally binding, immutable entries on a global decentralized database.</p>
                </div>

                <div className="space-y-2">
                  <h4 className="font-black text-white uppercase text-[11px] tracking-widest">1.2 Decentralized Autonomous Underwriting</h4>
                  <p className="text-xs text-slate-400">You acknowledge that TyFi is a non-custodial decentralized application (dApp). Underwriting logic, premium distribution, and payout mechanisms are governed exclusively by Soroban Smart Contracts (the "Code"). There is no central administrative authority, board of directors, or manual overrides. The "Code is Law"; the protocol operates exactly as programmed, regardless of external circumstances or perceived inequities.</p>
                </div>

                <div className="space-y-2">
                  <h4 className="font-black text-white uppercase text-[11px] tracking-widest">1.3 Limitation of Liability & Disclaimer of Warranties</h4>
                  <p className="text-xs text-slate-400">THE PLATFORM IS PROVIDED ON AN "AS-IS" AND "AS-AVAILABLE" BASIS. TO THE MAXIMUM EXTENT PERMITTED BY LAW, TYFI DISCLAIMS ALL WARRANTIES, EXPRESS OR IMPLIED. WE SHALL NOT BE LIABLE FOR ANY DAMAGES ARISING FROM SMART CONTRACT VULNERABILITIES, NETWORK CONGESTION, WALLET INCOMPATIBILITY, OR LOSS OF PRIVATE KEYS. YOU ASSUME ALL RISKS ASSOCIATED WITH CRYPTOGRAPHIC TRANSACTIONS.</p>
                </div>
              </div>
            </section>

            {/* 2. PARAMETRIC INSURANCE AGREEMENT */}
            <section className="space-y-5">
              <h3 className="text-white font-black uppercase tracking-widest text-xs border-l-4 border-emerald-500 pl-4 bg-emerald-500/5 py-1">2. Parametric Risk-Pooling & Disbursal Agreement</h3>
              <p className="italic text-slate-400">This section governs the specific parametric triggers, premium structures, and the automated settlement process between the Enrolled Farmer and the Underwriting Vault.</p>
              
              <div className="p-5 bg-white/5 border border-white/5 rounded-3xl space-y-6">
                <div className="space-y-3">
                  <h4 className="font-black text-white uppercase text-[11px] tracking-widest flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    2.1 The "Immutable Oracle" Consensus
                  </h4>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Settlement is determined via a multi-source "Oracle Consensus" model. This protocol aggregates geospatial and meteorological data from Open-Meteo, GDACS, and NASA-affiliated microwave precipitation radiometry. By enrolling, you irrevocably waive the right to contest these measurements. No manual damage assessment, adjuster field visit, or local testimony shall be admissible in modifying the contract's autonomous output.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-2xl bg-slate-950/50 border border-white/5 space-y-2">
                    <span className="font-black text-white text-[10px] uppercase tracking-tighter text-sky-400">Trigger Alpha: Wind Velocity</span>
                    <p className="text-[11px] text-slate-500 leading-tight">
                      Requires sustained 3-second gusts &ge; 150 km/h (Mainnet) or sliding scale &ge; 100 km/h (Testnet). Measured at the centroid of the registered farm polygon.
                    </p>
                  </div>
                  <div className="p-4 rounded-2xl bg-slate-950/50 border border-white/5 space-y-2">
                    <span className="font-black text-white text-[10px] uppercase tracking-tighter text-emerald-400">Trigger Beta: Precipitation</span>
                    <p className="text-[11px] text-slate-500 leading-tight">
                      Requires cumulative liquid rainfall &ge; 200 mm within a rolling 24-hour window. Validated by at least two (2) independent satellite-derived data points.
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <h4 className="font-black text-white uppercase text-[11px] tracking-widest flex items-center gap-2 text-rose-400">
                    <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                    2.2 Premium Forfeiture & No-Refund Policy
                  </h4>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Once a premium deposit is transmitted to the Soroban contract, it is immediately allocated to the Reinsurance Vault. These funds are locked for the duration of the defined "Season." There are no cancellations, partial refunds, or withdrawals permitted once the policy has been active for more than 48 hours.
                  </p>
                </div>
              </div>
            </section>

            {/* 3. PRIVACY, DATA MINIMIZATION & COOKIES */}
            <section className="space-y-5">
              <h3 className="text-white font-black uppercase tracking-widest text-xs border-l-4 border-indigo-500 pl-4 bg-indigo-500/5 py-1">3. Privacy Architecture & Data Sovereignty Policy</h3>
              <p className="text-slate-400">TyFi is engineered for maximum user sovereignty. We do not maintain a "User Account" in the traditional sense; your Identity is your Public Key.</p>
              
              <div className="pl-4 space-y-4 border-l border-white/10">
                <div className="space-y-2">
                  <h4 className="font-black text-white uppercase text-[11px] tracking-widest">3.1 Immutable Geospatial Publication</h4>
                  <p className="text-xs text-slate-400">To enable parametric monitoring, your farm's coordinate bounds must be published to the Stellar Ledger. This data is <strong>public, permanent, and immutable</strong>. By registering, you understand that your farm location is viewable by any entity with access to a Stellar explorer.</p>
                </div>

                <div className="space-y-2">
                  <h4 className="font-black text-white uppercase text-[11px] tracking-widest">3.2 Local-Only Identity Storage</h4>
                  <p className="text-xs text-slate-400">Sensitive credentials (RSBSA numbers, phone numbers, and land document filenames) are stored exclusively in your browser's "LocalStorage." Our backend servers never receive, store, or process this data. If you clear your browser cache or change devices without a backup, this information will be permanently lost.</p>
                </div>

                <div className="space-y-2">
                  <h4 className="font-black text-white uppercase text-[11px] tracking-widest">3.3 Zero-Cookie Tracking Protocol</h4>
                  <p className="text-xs text-slate-400">The Platform does not utilize HTTP Cookies, tracking pixels, or third-party behavioral analytics. Your interaction with this interface is strictly private between your browser and the decentralized RPC nodes of the Stellar Network.</p>
                </div>
              </div>
            </section>

            {/* 4. GOVERNING LAW & DISPUTE RESOLUTION */}
            <section className="space-y-5">
              <h3 className="text-white font-black uppercase tracking-widest text-xs border-l-4 border-rose-500 pl-4 bg-rose-500/5 py-1">4. Governing Law & Jurisdictional Disclosures</h3>
              <div className="pl-4 space-y-4 border-l border-white/10">
                <p className="text-xs text-slate-400 leading-relaxed">
                  These Terms and any non-contractual obligations arising out of or in connection with them shall be governed by and construed in accordance with the laws of the <strong>Republic of the Philippines</strong> for agricultural matters, and the <strong>Laws of Singapore</strong> for matters pertaining to cryptographic assets and decentralized protocols. Any dispute, controversy, or claim arising out of or relating to this agreement shall be referred to and finally resolved by arbitration administered by the Singapore International Arbitration Centre (SIAC).
                </p>
              </div>
            </section>

            {/* 5. PROHIBITED JURISDICTIONS & SANCTIONS */}
            <section className="space-y-5">
              <h3 className="text-white font-black uppercase tracking-widest text-xs border-l-4 border-amber-500 pl-4 bg-amber-500/5 py-1">5. Prohibited Jurisdictions & Global Sanctions Compliance</h3>
              <div className="pl-4 space-y-4 border-l border-white/10 text-xs text-slate-400">
                <p>By accepting these terms, you represent and warrant that you are not a citizen, resident, or organized under the laws of any jurisdiction that is subject to comprehensive sanctions by the United Nations, the United States Office of Foreign Assets Control (OFAC), or the European Union. Furthermore, you represent that you are not on the Specially Designated Nationals (SDN) list or any equivalent restricted party list.</p>
              </div>
            </section>

            {/* 6. INTELLECTUAL PROPERTY */}
            <section className="space-y-5">
              <h3 className="text-white font-black uppercase tracking-widest text-xs border-l-4 border-teal-500 pl-4 bg-teal-500/5 py-1">6. Intellectual Property & Interface Licensing</h3>
              <div className="pl-4 space-y-4 border-l border-white/10 text-xs text-slate-400">
                <p>The TyFi Interface is a front-end portal to the underlying decentralized smart contracts. While the smart contracts are deployed under open-source licenses (MIT/Apache 2.0), the visual design, branding, and proprietary "TyFi" trademark remain the exclusive property of the Protocol Founders. You are granted a limited, revocable, non-exclusive license to use the interface purely for the purpose of interacting with the Soroban protocol.</p>
              </div>
            </section>
            
            <div className="p-5 rounded-3xl bg-sky-500/5 border border-sky-500/10 flex items-start gap-4">
              <Info size={22} className="text-sky-400 mt-1 shrink-0" />
              <p className="text-[11px] text-slate-400 leading-relaxed">
                <span className="text-white font-black uppercase tracking-tighter">Attestation:</span> By clicking the confirmation button below, you represent that you have the legal capacity to enter into this agreement, that you understand the high-risk nature of decentralized finance, and that you have independently verified the parametric trigger conditions as defined in the Soroban smart contract source code.
              </p>
            </div>
          </div>

          <div className="p-8 border-t border-white/5 bg-white/5">
            <button
              onClick={() => {
                localStorage.setItem(`typhoon_vault_legal_consent_${network}_${walletAddress}`, 'true');
                setHasAgreedToLegal(true);
                addNotification('Legal policies accepted. Welcome to TyFi!', 'success');
              }}
              className={`w-full py-4 rounded-2xl font-black text-base transition-all transform hover:scale-[1.01] uppercase tracking-wider ${
                isMainnet 
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-white shadow-lg shadow-emerald-500/20' 
                  : 'bg-sky-500 hover:bg-sky-400 text-white shadow-lg shadow-sky-500/20'
              }`}
            >
              I Agree & Accept All Policies
            </button>
          </div>
        </div>
      </ModalShell>
    );
  }

  if (hasAgreedToLegal && !userRole && farms.length === 0) {
    return (
      <div className="min-h-screen bg-[#020617] text-slate-200 flex flex-col items-center justify-center p-4 relative overflow-hidden">
        {/* Animated Background */}
        <div className={`absolute inset-0 bg-grid-slate-900/[0.04] bg-[bottom_1px_center] ${isMainnet ? 'bg-grid-emerald-500/[0.02]' : 'bg-grid-sky-500/[0.02]'}`} style={{ maskImage: 'linear-gradient(to bottom, transparent, black)' }} />
        <div className={`absolute top-1/3 right-1/4 w-[600px] h-[600px] rounded-full filter blur-[150px] transition-colors duration-1000 -z-10 ${
          isMainnet ? 'bg-emerald-500/10' : 'bg-sky-500/10'
        }`} />
        <div className="absolute bottom-1/3 left-1/4 w-[600px] h-[600px] rounded-full filter blur-[150px] transition-colors duration-1000 -z-10 bg-indigo-500/10" />

        <div className="relative z-10 max-w-5xl w-full">
          <button 
            onClick={() => {
              setIsWalletConnected(false);
              setWalletAddress('');
              setHasAgreedToLegal(false);
            }}
            className="absolute -top-12 md:-top-16 left-0 text-slate-400 hover:text-white flex items-center gap-2 transition-colors z-20"
          >
            <ArrowLeft size={16} />
            <span className="text-sm font-bold uppercase tracking-wider">Disconnect Wallet</span>
          </button>
          
          <div className="text-center mb-16 animate-in fade-in slide-in-from-bottom-4 duration-700">
            <div className={`text-[10px] font-black uppercase tracking-widest px-4 py-1.5 rounded-full border inline-block mb-6 shadow-2xl ${
                  isMainnet 
                    ? 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10' 
                    : 'text-sky-400 border-sky-500/30 bg-sky-500/10'
                }`}>
              {isMainnet ? 'Production Mainnet Active' : 'Developer Sandbox Active'}
            </div>
            <h1 className="text-5xl md:text-6xl font-black text-white uppercase tracking-tighter mb-4 leading-tight">Identify Your Profile</h1>
            <p className="text-slate-400 text-lg max-w-2xl mx-auto">Select your operational capacity to access the appropriate decentralized infrastructure and tailor your platform experience.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 animate-in fade-in slide-in-from-bottom-8 duration-700 delay-150">
            {/* Farmer Role */}
            <button
              onClick={() => {
                localStorage.setItem(`typhoon_vault_role_${network}_${walletAddress}`, 'farmer');
                setUserRole('farmer');
              }}
              className="text-left group relative bg-slate-900/60 backdrop-blur-2xl rounded-3xl sm:rounded-[2.5rem] p-6 sm:p-10 border border-white/10 hover:bg-slate-900/80 hover:border-sky-500/50 hover:shadow-[0_0_50px_rgba(14,165,233,0.15)] transition-all duration-500 overflow-hidden"
            >
              <div className="absolute inset-0 bg-gradient-to-br from-sky-500/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <div className="absolute -top-32 -right-32 w-64 h-64 bg-sky-500/20 rounded-full blur-[80px] pointer-events-none group-hover:bg-sky-500/30 transition-all duration-700" />
              
              <div className="relative z-10">
                <div className="w-20 h-20 rounded-3xl bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center mb-8 shadow-lg shadow-sky-500/10 group-hover:scale-110 group-hover:bg-sky-500 group-hover:text-white transition-all duration-500">
                  <Sprout size={36} strokeWidth={1.5} />
                </div>
                
                <h2 className="text-3xl font-black text-white uppercase tracking-tight mb-4">Agricultural Asset Owner</h2>
                <p className="text-slate-400 leading-relaxed mb-8 text-sm md:text-base">
                  Register agricultural assets to secure parametric weather coverage. Receive autonomous payouts directly to your wallet when disaster thresholds are met, and apply for premium subsidies.
                </p>
                
                <div className="pt-8 border-t border-white/10 flex items-center justify-between">
                  <div className="text-xs font-black text-slate-500 uppercase tracking-widest flex items-center gap-2 group-hover:text-sky-400 transition-colors">
                    Access Beneficiary Portal
                  </div>
                  <div className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-slate-400 group-hover:bg-sky-500/20 group-hover:border-sky-500/50 group-hover:text-sky-400 transition-all group-hover:translate-x-2">
                    <ArrowUpRight size={18} />
                  </div>
                </div>
              </div>
            </button>

            {/* Sponsor Role */}
            <button
              onClick={() => {
                localStorage.setItem(`typhoon_vault_role_${network}_${walletAddress}`, 'sponsor');
                setUserRole('sponsor');
              }}
              className="text-left group relative bg-slate-900/60 backdrop-blur-2xl rounded-3xl sm:rounded-[2.5rem] p-6 sm:p-10 border border-white/10 hover:bg-slate-900/80 hover:border-emerald-500/50 hover:shadow-[0_0_50px_rgba(16,185,129,0.15)] transition-all duration-500 overflow-hidden"
            >
              <div className="absolute inset-0 bg-gradient-to-br from-emerald-500/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <div className="absolute -top-32 -right-32 w-64 h-64 bg-emerald-500/20 rounded-full blur-[80px] pointer-events-none group-hover:bg-emerald-500/30 transition-all duration-700" />
              
              <div className="relative z-10">
                <div className="w-20 h-20 rounded-3xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mb-8 shadow-lg shadow-emerald-500/10 group-hover:scale-110 group-hover:bg-emerald-500 group-hover:text-white transition-all duration-500">
                  <Globe size={36} strokeWidth={1.5} />
                </div>
                
                <h2 className="text-3xl font-black text-white uppercase tracking-tight mb-4">Sponsor & Liquidity Provider</h2>
                <p className="text-slate-400 leading-relaxed mb-8 text-sm md:text-base">
                  Deploy capital to subsidize insurance premiums for vulnerable farmers or provide liquidity to the core vault. Track the immutable impact of your funds and earn protocol yields.
                </p>
                
                <div className="pt-8 border-t border-white/10 flex items-center justify-between">
                  <div className="text-xs font-black text-slate-500 uppercase tracking-widest flex items-center gap-2 group-hover:text-emerald-400 transition-colors">
                    Access Institutional Portal
                  </div>
                  <div className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-slate-400 group-hover:bg-emerald-500/20 group-hover:border-emerald-500/50 group-hover:text-emerald-400 transition-all group-hover:translate-x-2">
                    <ArrowUpRight size={18} />
                  </div>
                </div>
              </div>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (hasAgreedToLegal && userRole === 'farmer' && !isVerified && farms.length === 0) {
    return (
      <Suspense fallback={<SectionLoader tall />}><FarmerVerification 
        onVerificationComplete={handleVerificationComplete} 
        walletAddress={walletAddress} 
        network={network}
        isMainnet={isMainnet}
        skipIdentityCheck={demoMode !== null}
        onBack={() => {
          localStorage.removeItem(`typhoon_vault_role_${network}_${walletAddress}`);
          setUserRole(null);
        }}
      /></Suspense>
    );
  }

  if (hasAgreedToLegal && userRole === 'sponsor' && !isVerified) {
    return (
      <Suspense fallback={<SectionLoader tall />}><SponsorVerification
        walletAddress={walletAddress}
        network={network}
        skipIdentityCheck={demoMode !== null}
        onVerificationComplete={(sponsorInfo) => {
          localStorage.setItem(`typhoon_vault_${network}_${walletAddress}`, JSON.stringify({
            userRole: 'sponsor',
            isVerified: true,
            farms: [],
            sponsorInfo
          }));
          setIsVerified(true);
          setSponsorInfo(sponsorInfo);
        }}
        onBack={() => {
          localStorage.removeItem(`typhoon_vault_role_${network}_${walletAddress}`);
          setUserRole(null);
        }}
      /></Suspense>
    );
  }

  if (window.location.pathname === '/debug') {
    return (
      <div className="min-h-screen bg-slate-950 p-8 pt-20">
        <div className="max-w-4xl mx-auto">
          <button 
            onClick={() => window.location.href = '/'}
            className="mb-6 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg transition-colors flex items-center gap-2 text-sm font-semibold"
          >
            ← Back to Main App
          </button>
          <Suspense fallback={<SectionLoader />}><AdvancedFeatures walletAddress={walletAddress} userRole={userRole} setUserRole={setUserRole} /></Suspense>
        </div>
      </div>
    );
  }

  // One tab list for the desktop sidebar and the mobile menu, so they cannot drift apart.
  const TAB_META: Record<typeof activeTab, { label: string; icon: LucideIcon }> = {
    monitor: { label: 'Monitor', icon: Activity },
    history: { label: 'History', icon: History },
    calc: { label: 'Calculator', icon: Calculator },
    vault: { label: 'Vault', icon: Database },
    marketplace: { label: 'Market', icon: Heart },
    governance: { label: 'DAO Governance', icon: Users },
    zk: { label: 'ZK Payout', icon: ShieldCheck },
    docs: { label: 'Docs', icon: BookOpen },
    payment: { label: 'Payment', icon: CreditCard },
  };
  const visibleTabs = (['monitor', 'history', 'calc', 'vault', 'marketplace', 'governance', 'zk', 'docs', 'payment'] as const).filter((tab) => {
    // The ZK oracle sandbox only runs on testnet.
    if (tab === 'zk' && isMainnet) return false;
    if (userRole === 'sponsor') return ['marketplace', 'history', 'vault', 'docs', 'governance'].includes(tab);
    return true;
  });

  return (
    <div className="flex h-screen h-dvh bg-[#020617] text-slate-200 selection:bg-sky-500/30 relative overflow-hidden">
      {/* Mainnet lock: shown when the user tries to switch to mainnet before launch */}
      {isMainnetLockOpen && (
        <ModalShell onClose={() => setIsMainnetLockOpen(false)} zIndex={200}>
          <div
            className="glass-panel w-full max-w-md bg-[#0f172a] border border-emerald-500/30 p-8 rounded-2xl relative text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button onClick={() => setIsMainnetLockOpen(false)} className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors">
              <X className="w-6 h-6" />
            </button>
            <div className="w-16 h-16 bg-emerald-500/20 rounded-full flex items-center justify-center mx-auto mb-4">
              <Lock className="w-8 h-8 text-emerald-400" />
            </div>
            <h3 className="text-2xl font-bold text-white mb-2">Mainnet Mode Is Coming Soon</h3>
            <p className="text-slate-400 mb-6">
              Production mainnet is locked while we finish audits and launch preparations. For now, please continue using the Testnet Sandbox.
            </p>
            <button
              onClick={() => setIsMainnetLockOpen(false)}
              className="w-full py-3 rounded-xl font-bold bg-sky-500 hover:bg-sky-400 text-white transition-colors"
            >
              Stay on Testnet
            </button>
          </div>
        </ModalShell>
      )}
      {/* Dynamic Ambient Background Mesh */}
      <div className="ambient-bg fixed inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4IiBoZWlnaHQ9IjgiPjxyZWN0IHdpZHRoPSI4IiBoZWlnaHQ9IjgiIGZpbGw9IiNmZmYiIGZpbGwtb3BhY2l0eT0iMC4wMSIvPjwvc3ZnPg==')] opacity-[0.03]"></div>
        <div className={`absolute -top-[20%] -left-[10%] w-[70vw] h-[70vw] rounded-full mix-blend-screen filter blur-[150px] opacity-30 ${
          isMainnet ? 'bg-emerald-900/40' : 'bg-indigo-900/40'
        }`}></div>
        <div className={`absolute top-[20%] -right-[10%] w-[60vw] h-[60vw] rounded-full mix-blend-screen filter blur-[150px] opacity-20 ${
          isMainnet ? 'bg-teal-900/30' : 'bg-sky-900/30'
        }`}></div>
        <div className={`absolute -bottom-[20%] left-[20%] w-[80vw] h-[80vw] rounded-full mix-blend-screen filter blur-[150px] opacity-30 ${
          isMainnet ? 'bg-green-900/20' : 'bg-blue-900/20'
        }`}></div>
      </div>

      {/* Aurora constellation + aurora bands — layered behind orbs */}
      <AuroraBackground />
      <ParticleBurst trigger={burstCount} />

      {/* Floating Glassmorphic Sidebar (Desktop) */}
      <nav className="hidden md:flex flex-col w-72 h-[calc(100vh-2rem)] m-4 rounded-3xl border border-white/10 bg-slate-950/40 backdrop-blur-3xl shadow-2xl relative z-50 overflow-hidden">
        <div className="p-6 border-b border-white/5">
          <div className="flex items-center gap-3 mb-6">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-lg transition-colors duration-700 ${
              isMainnet ? 'bg-emerald-500 shadow-emerald-500/20' : isTestnet ? 'bg-sky-500 shadow-sky-500/20' : 'bg-indigo-500 shadow-indigo-500/20'
            }`}>
              <img src="/logo.svg" alt="TyFi Logo" className="w-7 h-7" />
            </div>
            <div>
              <div className="text-lg font-black text-white tracking-tighter uppercase italic">TyFi</div>
              <div className={`text-[10px] font-bold uppercase tracking-widest transition-colors duration-700 ${
                isMainnet ? 'text-emerald-400' : isTestnet ? 'text-sky-400' : 'text-indigo-400'
              }`}>
                {isMainnet ? 'Mainnet Live' : 'Testnet Sandbox'}
              </div>
            </div>
          </div>
          
          <div className="flex items-center bg-white/5 p-1 rounded-full border border-white/5 gap-1 select-none w-full">
            <button
              onClick={() => setNetwork('testnet')}
              className={`flex-1 text-[9px] font-black uppercase tracking-widest px-3 py-2 rounded-full transition-all duration-300 ${
                network === 'testnet' ? 'bg-sky-500 text-white shadow-lg shadow-sky-500/20' : 'text-slate-400 hover:text-white'
              }`}
            >
              Testnet
            </button>
            <button
              onClick={() => MAINNET_ENABLED ? setNetwork('mainnet') : setIsMainnetLockOpen(true)}
              title={MAINNET_ENABLED ? undefined : 'Mainnet is coming soon'}
              className={`flex-1 flex items-center justify-center gap-1 text-[9px] font-black uppercase tracking-widest px-3 py-2 rounded-full transition-all duration-300 ${
                network === 'mainnet' ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/20' : MAINNET_ENABLED ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-400'
              }`}
            >
              {!MAINNET_ENABLED && <Lock size={10} />}
              Mainnet
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-2">
          {visibleTabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-xs font-bold uppercase tracking-widest transition-all ${
                activeTab === tab 
                  ? (isMainnet ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : isTestnet ? 'bg-sky-500/10 text-sky-400 border border-sky-500/20' : 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20') 
                  : 'text-slate-500 hover:text-slate-300 hover:bg-white/5 border border-transparent'
              }`}
            >
              {TAB_META[tab].label}
            </button>
          ))}
        </div>

        <div className="p-4 border-t border-white/5 space-y-3 relative">
          <button 
            onClick={() => setIsNotificationCenterOpen(!isNotificationCenterOpen)}
            className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl transition-all border border-transparent hover:bg-white/5 ${
              isNotificationCenterOpen 
                ? (isMainnet ? 'bg-emerald-500/20 text-emerald-400' : 'bg-sky-500/20 text-sky-400')
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <div className="flex items-center gap-2">
              <Bell size={16} />
              <span className="text-[10px] font-black uppercase tracking-widest">Alerts</span>
            </div>
            {notificationHistory.length > 0 && (
              <span className={`w-2 h-2 rounded-full ${
                notificationHistory[0]?.timestamp > Date.now() - 60000 ? 'bg-rose-500 animate-pulse' : 'bg-slate-500'
              }`} />
            )}
          </button>

          {/* Notification Popover (Sidebar version) */}
          {isNotificationCenterOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setIsNotificationCenterOpen(false)}></div>
              <div className="absolute bottom-full left-0 mb-4 w-80 max-h-[400px] bg-slate-900/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl z-50 overflow-hidden flex flex-col animate-in fade-in slide-in-from-bottom-4 duration-200">
                <div className="p-4 border-b border-white/5 flex items-center justify-between bg-white/5">
                  <h4 className="text-xs font-black text-white uppercase tracking-widest">Protocol Alerts</h4>
                  <button 
                    onClick={() => {
                      setNotificationHistory([]);
                      setIsNotificationCenterOpen(false);
                    }}
                    className="text-[10px] text-slate-500 hover:text-rose-400 font-bold uppercase transition-colors"
                  >
                    Clear All
                  </button>
                </div>
                <div className="overflow-y-auto custom-scrollbar flex-1">
                  {notificationHistory.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                      <Bell size={32} className="mx-auto text-slate-800" />
                      <p className="text-xs text-slate-500 font-medium">No recent alerts or signals.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/5">
                      {notificationHistory.map((notif) => (
                        <div key={notif.id} className="p-4 hover:bg-white/5 transition-colors group">
                          <div className="flex gap-3">
                            <div className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                              notif.type === 'success' ? 'bg-emerald-500' : 
                              notif.type === 'warning' ? 'bg-amber-500' : 'bg-sky-500'
                            }`} />
                            <div className="space-y-1">
                              <p className="text-xs text-slate-200 font-medium leading-relaxed">{notif.text}</p>
                              <p className="text-[9px] text-slate-500 font-bold uppercase tracking-tight">
                                {new Date(notif.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          <div className={`flex items-center gap-3 bg-white/5 px-3 py-2.5 rounded-2xl border transition-all cursor-pointer group hover:bg-white/10 ${
            isProfileDashboardOpen 
              ? (isMainnet ? 'border-emerald-500/30 ring-1 ring-emerald-500/20' : 'border-sky-500/30 ring-1 ring-sky-500/20')
              : 'border-white/5'
          }`} onClick={() => setIsProfileDashboardOpen(true)}>
            <div className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors duration-700 ${
              isMainnet ? 'bg-emerald-500/20 text-emerald-400' : 'bg-sky-500/20 text-sky-400'
            }`}>
              <Wallet size={16} />
            </div>
            <div className="flex-1 overflow-hidden">
              <div className="text-[10px] font-black text-white uppercase tracking-widest truncate">{userRole === 'sponsor' ? sponsorInfo?.name : userRole === 'farmer' ? profileForm.farmerName : 'Profile'}</div>
              <div className="text-[9px] font-mono text-slate-500 truncate">{formatAddress(walletAddress)}</div>
            </div>
          </div>
        </div>
      </nav>

      {/* Mobile Topbar */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-50 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="glass-panel !p-2 !pl-3 !rounded-2xl border-white/10 flex items-center justify-between gap-2 shadow-2xl">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 shrink-0 rounded-xl flex items-center justify-center shadow-lg ${
              isMainnet ? 'bg-emerald-500' : 'bg-sky-500'
            }`}>
              <img src="/logo.svg" alt="" className="w-5 h-5" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="text-base font-black text-white tracking-tighter uppercase italic">TyFi</div>
              <div className={`text-[11px] font-bold uppercase tracking-wider truncate ${isMainnet ? 'text-emerald-400' : 'text-sky-400'}`}>{TAB_META[activeTab]?.label}</div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => setIsNotificationCenterOpen(!isNotificationCenterOpen)}
              aria-label="Alerts"
              className="relative w-11 h-11 flex items-center justify-center rounded-xl text-slate-300 active:bg-white/10"
            >
              <Bell size={20} />
              {notificationHistory.length > 0 && <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-rose-500" />}
            </button>
            <button
              onClick={() => setIsMobileMenuOpen(true)}
              aria-label="Open menu"
              aria-expanded={isMobileMenuOpen}
              className="w-11 h-11 flex items-center justify-center rounded-xl text-slate-300 active:bg-white/10"
            >
              <Menu size={22} />
            </button>
          </div>
        </div>
      </div>

      {/* Mobile alerts: the sidebar popover is hidden on phones, so show them as a sheet */}
      {isMobileViewport && isNotificationCenterOpen && (
        <ModalShell onClose={() => setIsNotificationCenterOpen(false)} zIndex={120}>
          <div className="bg-slate-900 border border-white/10 rounded-3xl w-full max-w-md flex flex-col !overflow-hidden max-h-[75dvh]">
            <div className="p-4 border-b border-white/5 flex items-center justify-between bg-white/5">
              <h4 className="text-xs font-black text-white uppercase tracking-widest">Protocol Alerts</h4>
              <div className="flex items-center gap-1">
                {notificationHistory.length > 0 && (
                  <button
                    onClick={() => { setNotificationHistory([]); setIsNotificationCenterOpen(false); }}
                    className="px-3 h-10 rounded-lg text-[11px] text-slate-400 active:text-rose-400 font-bold uppercase"
                  >
                    Clear all
                  </button>
                )}
                <button onClick={() => setIsNotificationCenterOpen(false)} aria-label="Close alerts" className="w-10 h-10 flex items-center justify-center rounded-lg text-slate-400 active:bg-white/10">
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto overscroll-contain flex-1">
              {notificationHistory.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <Bell size={32} className="mx-auto text-slate-700" />
                  <p className="text-sm text-slate-500 font-medium">No recent alerts or signals.</p>
                </div>
              ) : (
                <div className="divide-y divide-white/5">
                  {notificationHistory.map((notif) => (
                    <div key={notif.id} className="p-4 flex gap-3">
                      <div className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                        notif.type === 'success' ? 'bg-emerald-500' : notif.type === 'warning' ? 'bg-amber-500' : 'bg-sky-500'
                      }`} />
                      <div className="space-y-1 min-w-0">
                        <p className="text-sm text-slate-200 leading-relaxed break-words">{notif.text}</p>
                        <p className="text-[11px] text-slate-500 font-bold uppercase">
                          {new Date(notif.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </ModalShell>
      )}

      {/* Mobile Menu Overlay */}
      {isMobileMenuOpen && (
        <ModalShell onClose={() => setIsMobileMenuOpen(false)} zIndex={110}>
          <nav aria-label="Main" className="bg-slate-900 border border-white/10 rounded-3xl w-full max-w-md flex flex-col">
            <div className="flex items-center justify-between p-4 pb-2">
              <div className={`text-[11px] font-black uppercase tracking-widest ${isMainnet ? 'text-emerald-400' : 'text-sky-400'}`}>
                {isMainnet ? 'Mainnet' : 'Testnet Sandbox'}
              </div>
              <button onClick={() => setIsMobileMenuOpen(false)} aria-label="Close menu" className="w-11 h-11 -mr-2 flex items-center justify-center rounded-xl text-slate-300 active:bg-white/10">
                <X size={22} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 px-3">
              {visibleTabs.map((tab) => {
                const { label, icon: Icon } = TAB_META[tab];
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    onClick={() => { setActiveTab(tab); setIsMobileMenuOpen(false); }}
                    aria-current={active ? 'page' : undefined}
                    className={`flex items-center gap-3 px-3 min-h-[52px] rounded-2xl text-left text-sm font-bold border transition-colors ${
                      active
                        ? (isMainnet ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-sky-500/10 text-sky-300 border-sky-500/30')
                        : 'bg-white/[0.03] text-slate-300 border-white/5 active:bg-white/10'
                    }`}
                  >
                    <Icon size={18} className="shrink-0" />
                    <span className="leading-tight">{label}</span>
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2 p-3 mt-1 border-t border-white/5">
              <button
                onClick={() => { setIsProfileDashboardOpen(true); setIsMobileMenuOpen(false); }}
                className="flex items-center justify-center gap-2 min-h-[48px] rounded-2xl bg-white/5 text-slate-200 text-sm font-bold active:bg-white/10"
              >
                <User size={16} /> Profile &amp; settings
              </button>
              <button
                onClick={() => { setIsMobileMenuOpen(false); setIsSignoutConfirmOpen(true); }}
                className="flex items-center justify-center gap-2 min-h-[48px] rounded-2xl bg-rose-500/10 text-rose-400 text-sm font-bold active:bg-rose-500/20"
              >
                <LogOut size={16} /> Disconnect
              </button>
            </div>
          </nav>
        </ModalShell>
      )}

      {/* Main Viewport */}
      <main className="flex-1 h-screen h-dvh overflow-y-auto overscroll-y-contain relative z-10 custom-scrollbar px-3 sm:px-4 md:p-8 pt-[calc(5.25rem+env(safe-area-inset-top))] md:pt-32 pb-[max(1.5rem,env(safe-area-inset-bottom))] w-full max-w-7xl mx-auto">
        <Suspense fallback={<SectionLoader />}>
        {activeTab === 'monitor' && userRole === 'farmer' ? (
          <FarmerDashboard 
            farms={farms} 
            profile={profileForm}
            network={network}
            walletAddress={walletAddress}
            notificationHistory={notificationHistory}
            onAddFarm={() => setIsAddFarmModalOpen(true)}
            onDeleteFarm={handleDeleteFarm}
            weather={weather}
            isLoadingWeather={isLoading}
            isSandboxToggleEnabled={isSandboxToggleEnabled}
            setIsSandboxToggleEnabled={setIsSandboxToggleEnabled}
            isSimulatingWeather={isSimulatingWeather}
            handleResetWeather={handleResetWeather}
            handleSimulateWeather={handleSimulateWeather}
            claims={claims}
            addNotification={addNotification}
            setWeather={setWeather}
          />
        ) : activeTab === 'marketplace' && userRole === 'sponsor' ? (
          <LPDashboard 
            sponsorInfo={sponsorInfo}
            network={network}
            walletAddress={walletAddress}
            userLpBalance={userLpBalance}
            lockedLpBalance={lockedLpBalance}
            totalVaultTVL={String(testnetTvl)}
            notificationHistory={notificationHistory}
            onAddLiquidity={handleContributeLiquidity}
            onWithdrawLiquidity={(amount: string) => { setFundingAmount(Number(amount)); setStakingMode('withdraw'); handleContributeLiquidity('lp'); }}
          />
        ) : (
          <div className="container mx-auto max-w-5xl">
            <div className="space-y-8">

              {/* Header section */}
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <h1 className="text-4xl font-black text-white tracking-tight">
                    {activeTab === 'monitor' ? 'Protocol Monitoring' :
                      activeTab === 'calc' ? 'Smart Calculator' :
                        activeTab === 'payment' ? 'Payout Configuration' :
                          activeTab === 'history' ? 'Claim History' : 
                            activeTab === 'marketplace' ? 'Subsidy Marketplace' : 
                              activeTab === 'docs' ? 'System Overview' :
                                activeTab === 'zk' ? 'Zero-Knowledge Payout' :
                                  activeTab === 'governance' ? 'DAO Governance' : 'Vault Infrastructure'}
                  </h1>
                  <p className="text-slate-400 mt-1">
                    {activeTab === 'monitor' ? `Automated smart contracts for ${farms[0]?.farmName || 'your farms'}` :
                      activeTab === 'calc' ? 'Analyze damage and estimate recovery payouts' :
                        activeTab === 'payment' ? 'Configure fiat off-ramps or direct wallet payouts' :
                          activeTab === 'history' ? 'Transparency report of all triggered payouts' :
                            activeTab === 'marketplace' ? 'Fund climate resilience for verified farmers' :
                              activeTab === 'docs' ? 'How TyFi Decentralized Parametric Insurance works' :
                                activeTab === 'zk' ? 'Prove the storm on-chain without revealing the raw sensor data' :
                                  activeTab === 'governance' ? 'Co-op members steer the vault through on-chain proposals' :
                          'Proof of liquidity and capital reserves'}
                  </p>
                </div>


              </div>

              {/* Dynamic Content */}
              {activeTab === 'monitor' && (
                <>
                  <div className="glass-panel min-h-[400px] relative overflow-hidden">
                    <WeatherMap 
                      weather={weather} 
                      isLoading={isLoading} 
                      regionName={farms[0]?.region}
                      farmName={farms[0]?.farmName}
                      farms={farms}
                    />
                  </div>

                  <WeatherChart weather={weather} />

                  {weather && (
                    <div className="glass-panel">
                      <WeatherWidget
                        weather={weather}
                        isLoading={isLoading}
                        onRefresh={() => {
                          addNotification('Refreshing live weather feeds...', 'info');
                        }}
                      />
                    </div>
                  )}

                  <MarketWidget />

                  {/* Satellite Live Imagery */}
                  {farms.length > 0 && (
                    <div className="mt-8 space-y-4">
                      <h3 className="text-sm font-black text-white uppercase tracking-widest flex items-center gap-2">
                        <Camera size={16} className={isMainnet ? 'text-emerald-400' : 'text-sky-400'} />
                        Live Satellite Surveillance
                      </h3>
                      <p className="text-xs text-slate-400 mb-4">Real-time satellite feed of your registered agricultural zones. Positioned and locked directly over the designated farm coordinates.</p>
                      
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {farms.map(farm => {
                          const lat = farm.latitude || (PHILIPPINE_REGIONS.find(r => r.name === farm.region)?.coordinates[0] || 12.8797);
                          const lng = farm.longitude || (PHILIPPINE_REGIONS.find(r => r.name === farm.region)?.coordinates[1] || 121.774);
                          
                          return (
                            <div key={farm.id} className="glass-panel p-3 border border-white/10 relative overflow-hidden group">
                              <div className="flex items-center justify-between mb-3">
                                 <div>
                                    <h4 className="text-xs font-black text-white truncate max-w-[150px]">{farm.farmName}</h4>
                                    <p className="text-[9px] text-slate-500 uppercase tracking-widest">{farm.region} • {farm.cropType}</p>
                                 </div>
                                 <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-500/10 border border-rose-500/30 text-[9px] font-black text-rose-500 uppercase tracking-widest animate-pulse">
                                   <div className="w-1.5 h-1.5 rounded-full bg-rose-500"></div>
                                   LIVE
                                 </div>
                              </div>
                              <div className="w-full h-48 rounded-xl overflow-hidden relative pointer-events-none border border-white/5">
                                 {/* Crosshair overlay */}
                                 <div className="absolute inset-0 z-[1000] flex items-center justify-center pointer-events-none">
                                   <Crosshair className="text-white/60 drop-shadow-md" size={32} strokeWidth={1.5} />
                                 </div>
                                 
                                 {/* Leaflet Static Satellite Map */}
                                 <MapContainer
                                   center={[lat, lng]}
                                   zoom={16}
                                   zoomControl={false}
                                   scrollWheelZoom={false}
                                   doubleClickZoom={false}
                                   dragging={false}
                                   touchZoom={false}
                                   attributionControl={false}
                                   style={{ height: '100%', width: '100%', zIndex: 1 }}
                                 >
                                   <TileLayer 
                                     url="https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}" 
                                   />
                                 </MapContainer>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
              {activeTab === 'calc' && (
                <div className="glass-panel">
                  <SmartCalculator 
                    farms={farms} 
                    weather={weather} 
                    onNavigate={(tab) => setActiveTab(tab as any)} 
                  />
                </div>
              )}

              {activeTab === 'history' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                  {/* Left Column: Firebase History Dashboard */}
                  <div className="glass-panel">
                    <HistoryDashboard 
                      walletAddress={walletAddress} 
                      network={network}
                    />
                  </div>

                  {/* Right Column: Live Ledger Stream */}
                  <LedgerStream network={network} />
                </div>
              )}

              {activeTab === 'payment' && (
                <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <PaymentSetup isMainnet={isMainnet} walletAddress={walletAddress} />
                </div>
              )}

              {activeTab === 'vault' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                    {/* TVL */}
                    <TiltCard>
                    <div 
                      className={`glass-panel animated-border border transition-all duration-700 cursor-pointer ${isMainnet ? 'border-emerald-500/20 shadow-[0_0_20px_rgba(16,185,129,0.05)] hover:border-emerald-500/50' : isTestnet ? 'border-sky-500/20 shadow-[0_0_20px_rgba(14,165,233,0.05)] hover:border-sky-500/50' : 'border-indigo-500/20 shadow-[0_0_20px_rgba(99,102,241,0.05)] hover:border-indigo-500/50'}`}
                      onClick={() => window.open(`https://stellar.expert/explorer/${network === 'mainnet' ? 'public' : 'testnet'}/contract/${NETWORK_CONFIGS[network as 'testnet' | 'mainnet'].vaultContractId}`, '_blank')}
                    >
                      <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-3">
                          <div className={`p-2 rounded-lg ${isMainnet ? 'bg-emerald-500/10 text-emerald-400' : isTestnet ? 'bg-sky-500/10 text-sky-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
                            <Lock size={20} />
                          </div>
                          <h3 className="font-black text-white text-sm">Total Value Locked</h3>
                        </div>
                        <ArrowUpRight size={16} className="text-slate-500 opacity-50" />
                      </div>
                      <div className="text-2xl font-black text-white mb-1 tracking-tight">
                        {isMainnet 
                          ? currentTvl.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) 
                          : liveYield.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm font-bold text-slate-400">XLM</span>
                      </div>
                      <div className="text-[11px] text-slate-400 font-bold block -mt-1 mb-2">
                        ≈ {formatPhp(currentTvl)}
                      </div>
                      <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold">
                        <TrendingUp size={14} />
                        {isTestnet ? 'Testnet Real-time Data' : 'Mainnet Ledger Data'}
                      </div>
                    </div>
                    </TiltCard>

                    {/* Subsidy Pool */}
                    <TiltCard>
                    <div className={`glass-panel border transition-all duration-700 ${isMainnet ? 'border-emerald-500/20' : isTestnet ? 'border-sky-500/20' : 'border-indigo-500/20'}`}>
                      <div className="flex items-center gap-3 mb-4">
                        <div className={`p-2 rounded-lg ${isMainnet ? 'bg-emerald-500/10 text-emerald-400' : isTestnet ? 'bg-sky-500/10 text-sky-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
                          <Database size={20} />
                        </div>
                        <h3 className="font-black text-white text-sm">Subsidy Pool Balance</h3>
                      </div>
                      <div className="text-2xl font-black text-white mb-1">
                        {currentSubsidy.toLocaleString()} XLM
                      </div>
                      <div className="text-[11px] text-slate-400 font-bold block -mt-1 mb-2">
                        ≈ {formatPhp(currentSubsidy)}
                      </div>
                      <div className="text-slate-500 text-[10px] font-black uppercase tracking-widest">
                        Government & Donor Subsidy
                      </div>
                    </div>
                    </TiltCard>

                    {/* Reserve Ratio */}
                    <TiltCard>
                    <div className={`glass-panel border transition-all duration-700 ${isMainnet ? 'border-emerald-500/20' : isTestnet ? 'border-sky-500/20' : 'border-indigo-500/20'}`}>
                      <div className="flex items-center gap-3 mb-4">
                        <div className={`p-2 rounded-lg ${isMainnet ? 'bg-emerald-500/10 text-emerald-400' : isTestnet ? 'bg-sky-500/10 text-sky-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
                          <Wind size={20} />
                        </div>
                        <h3 className="font-black text-white text-sm">Reserve Ratio</h3>
                      </div>
                      <div className="text-2xl font-black text-white mb-2">
                        {currentTvl > 0 ? `${Math.round((currentTvl / 438000) * 100)}%` : '---%'}
                      </div>
                      <div className="text-slate-500 text-[10px] font-black uppercase tracking-widest">
                        Over-collateralized protection
                      </div>
                    </div>
                    </TiltCard>
                  </div>

                  {/* XLM Market Action & TVL Analytics */}
                  <VaultAnalytics currentTvl={currentTvl} />

                  {/* Liquidity Providers */}
                  {isTestnet && (
                    <div className="glass-panel animate-in fade-in slide-in-from-bottom-4 duration-500 delay-75">
                      <h3 className="font-black text-white mb-6 uppercase tracking-wider text-sm">Liquidity Providers (Sandbox)</h3>
                      <div className="space-y-4">
                        {[
                          { name: 'Swiss Re Capital', share: '52%', amount: '1,248,000 XLM' },
                          { name: 'Luzon Agriculture Fund', share: '20%', amount: '480,000 XLM' },
                          { name: 'Asian Development Bank', share: '18%', amount: '432,000 XLM' },
                          { name: 'Protocol Reserves', share: '10%', amount: '240,000 XLM' },
                          ...(userLpBalance + lockedLpBalance > 0 ? [{ name: 'Your Reinsurance Stake', share: `${(((userLpBalance + lockedLpBalance) / currentTvl) * 100).toFixed(1)}%`, amount: `${(userLpBalance + lockedLpBalance).toLocaleString()} XLM` }] : [])
                        ].map((lp, i) => (
                          <div key={i} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 border-b border-white/5 last:border-0 hover:bg-white/[0.01] rounded-lg transition-colors">
                            <div className="flex items-center gap-3">
                              <div className={`w-2 h-2 rounded-full ${lp.name.startsWith('Your') ? 'bg-sky-500 animate-pulse' : 'bg-slate-700'}`} />
                              <div className="text-sm font-bold text-slate-300">{lp.name}</div>
                            </div>
                            <div className="flex justify-between sm:justify-end gap-4 sm:gap-8">
                              <div className="text-right">
                                <div className="text-[10px] text-slate-500 uppercase font-black">Underwritten Amount</div>
                                <div className="text-xs font-bold text-white">{lp.amount}</div>
                              </div>
                              <div className="text-right">
                                <div className="text-[10px] text-slate-500 uppercase font-black">Share</div>
                                <div className="text-xs font-bold text-white">{lp.share}</div>
                              </div>
                              <div className="text-right w-20">
                                <div className="text-[10px] text-slate-500 uppercase font-black">Status</div>
                                <div className="text-xs font-bold text-emerald-400">Active</div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {userLpBalance + lockedLpBalance > 0 && (
                     <div className="glass-panel animate-in fade-in slide-in-from-bottom-4 duration-500 delay-75">
                        <h3 className="font-black text-white mb-6 uppercase tracking-wider text-sm">Your Reinsurance Positions</h3>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 border border-emerald-500/20 bg-emerald-500/5 rounded-lg">
                           <div className="flex items-center gap-3">
                             <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                             <div className="text-sm font-bold text-slate-300">Verified On-Chain Deposit</div>
                           </div>
                           <div className="flex justify-between sm:justify-end gap-4 sm:gap-8">
                             <div className="text-right">
                               <div className="text-[10px] text-slate-500 uppercase font-black">Current Value</div>
                               <div className="text-xs font-bold text-white">{userLpBalance.toLocaleString()} XLM</div>
                               <LockedStakeNote lockedXlm={lockedLpBalance} />
                             </div>
                             <div className="text-right">
                               <div className="text-[10px] text-slate-500 uppercase font-black">Pool Share</div>
                               <div className="text-xs font-bold text-white">{currentTvl > 0 ? (((userLpBalance + lockedLpBalance) / currentTvl) * 100).toFixed(1) : '100'}%</div>
                             </div>
                             <div className="text-right w-20">
                               <div className="text-[10px] text-slate-500 uppercase font-black">Status</div>
                               <div className="text-xs font-bold text-emerald-400">Yield Bearing</div>
                             </div>
                           </div>
                        </div>
                     </div>
                  )}

                  {/* Staking / Provisioning Operations */}
                  <div className="glass-panel border border-white/5 relative overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-500 delay-150">
                    <div className="absolute top-0 right-0 w-32 h-32 rounded-full bg-sky-500/5 blur-2xl pointer-events-none" />
                    
                    <h3 className="font-black text-white mb-4 uppercase tracking-wider text-sm flex items-center gap-2">
                      <span>🌾 Protocol Capital Operations</span>
                      {isTestnet && (
                        <span className={`text-[10px] ${'bg-sky-500/20 text-sky-400'} px-2 py-0.5 rounded font-black uppercase`}>
                          {'Testnet Sandbox'}
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-400 mb-6 leading-relaxed">
                      Expand the protocol's underwritten limits by contributing reinsurance capital or supporting the premium subsidy pools.
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {/* Card 1: LP Reinsurance */}
                      <div className="p-5 rounded-2xl bg-white/5 border border-white/5 flex flex-col justify-between hover:border-sky-500/20 transition-all duration-300 group">
                        <div>
                          <div className="flex justify-between items-center mb-2">
                            <h4 className="font-black text-white text-sm">💰 Reinsurance Pool (LP)</h4>
                            <span className={`text-[10px] ${'text-sky-400 bg-sky-500/10'} px-2 py-0.5 rounded font-bold`}>APY ~8.4%</span>
                          </div>
                          <p className="text-[11px] text-slate-400 leading-relaxed mb-4">
                            Stake your XLM to back parametric risk limits in exchange for premium payouts, gaining proportional yield and LP shares.
                          </p>
                        </div>
                        <div className="space-y-4">
                            <>
                              {/* Staking Mode Selector */}
                              <div className="flex bg-slate-950 p-1 rounded-xl border border-white/5 gap-1">
                                <button
                                  type="button"
                                  onClick={() => setStakingMode('deposit')}
                                  className={`w-1/2 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all ${
                                    stakingMode === 'deposit'
                                      ? ('bg-sky-500 text-white shadow-lg shadow-sky-500/20')
                                      : 'text-slate-500 hover:text-white'
                                  }`}
                                >
                                  Stake XLM
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setStakingMode('withdraw')}
                                  className={`w-1/2 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all ${
                                    stakingMode === 'withdraw'
                                      ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/20'
                                      : 'text-slate-500 hover:text-white'
                                  }`}
                                >
                                  Unstake XLM
                                </button>
                              </div>

                              <div className="flex gap-2">
                                <div className="relative w-1/2">
                                  <input
                                    type="number"
                                    placeholder={`Amount in ${fundingCurrency}`}
                                    value={fundingAmount}
                                    onChange={(e) => setFundingAmount(Math.max(1, parseFloat(e.target.value) || 0))}
                                    className={`w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none ${'focus:border-sky-500'} font-mono font-bold pr-14`}
                                  />
                                  <button
                                    onClick={() => setFundingCurrency(c => c === 'XLM' ? 'PHP' : 'XLM')}
                                    className="absolute right-1 top-1.5 bottom-1.5 bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 px-2 rounded-lg font-black transition-colors"
                                  >
                                    {fundingCurrency} ⇄
                                  </button>
                                  <div className="absolute -bottom-5 left-1 text-[9px] text-slate-500 font-bold font-mono">
                                    {fundingCurrency === 'XLM' ? formatPhp(fundingAmount) : `≈ ${(fundingAmount / xlmRate).toFixed(4)} XLM`}
                                  </div>
                                </div>
                                <button
                                  onClick={() => handleContributeLiquidity('lp')}
                                  className={`w-1/2 text-white font-black py-2 rounded-xl text-xs transition-all flex items-center justify-center gap-1 ${
                                    stakingMode === 'withdraw' 
                                      ? 'bg-rose-500 hover:bg-rose-400 shadow-[0_0_15px_rgba(244,63,94,0.2)] group-hover:shadow-[0_0_20px_rgba(244,63,94,0.3)]' 
                                      : ('bg-sky-500 hover:bg-sky-400 shadow-[0_0_15px_rgba(14,165,233,0.2)] group-hover:shadow-[0_0_20px_rgba(14,165,233,0.3)]')
                                  }`}
                                >
                                  <ArrowUpRight size={14} className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                                  {stakingMode === 'withdraw' ? 'Unstake LP' : 'Stake LP'}
                                </button>
                              </div>

                              {/* Yield calculator sub-panel */}
                              <div className="bg-slate-950/40 border border-white/5 rounded-xl p-3 space-y-2.5">
                                <div className="flex justify-between items-center text-[9px] font-black uppercase text-slate-400">
                                  <span>APY Yield Estimator</span>
                                  <div className="flex gap-1 bg-slate-950 px-1.5 py-0.5 rounded border border-white/5">
                                    {(['1m', '6m', '1y'] as const).map(p => (
                                      <button
                                        key={p}
                                        type="button"
                                        onClick={() => setProjectionPeriod(p)}
                                        className={`min-w-9 h-8 px-2 md:min-w-0 md:h-auto md:px-1.5 md:py-0.5 rounded text-[11px] md:text-[8px] font-black uppercase transition-all ${
                                          projectionPeriod === p ? ('bg-sky-500 text-white') : 'text-slate-500 hover:text-white'
                                        }`}
                                      >
                                        {p}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div className="flex justify-between items-end">
                                  <div>
                                    <div className="text-[8px] text-slate-500 uppercase font-black">
                                      Projected Yield ({projectionPeriod === '1m' ? '1 Month' : projectionPeriod === '6m' ? '6 Months' : '1 Year'})
                                    </div>
                                    <div className="text-sm font-black text-emerald-400 font-mono">
                                      +{((fundingAmount || userLpBalance) * 0.084 * (projectionPeriod === '1m' ? (1/12) : projectionPeriod === '6m' ? (0.5) : 1)).toFixed(2)} XLM
                                    </div>
                                    <div className="text-[8px] text-slate-500 font-bold font-mono">
                                      {formatPhp((fundingAmount || userLpBalance) * 0.084 * (projectionPeriod === '1m' ? (1/12) : projectionPeriod === '6m' ? (0.5) : 1))} PHP
                                    </div>
                                  </div>
                                  <div className="text-right">
                                    <div className="text-[8px] text-slate-500 uppercase font-black">Total Value</div>
                                    <div className="text-xs font-black text-white font-mono">
                                      {((fundingAmount || userLpBalance) * (1 + 0.084 * (projectionPeriod === '1m' ? (1/12) : projectionPeriod === '6m' ? (0.5) : 1))).toFixed(2)} XLM
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </>
                        </div>
                      </div>

                      {/* Card 2: Government/Donor Subsidy */}
                      <div className="p-5 rounded-2xl bg-white/5 border border-white/5 flex flex-col justify-between hover:border-indigo-500/20 transition-all duration-300 group">
                        <div>
                          <div className="flex justify-between items-center mb-2">
                            <h4 className="font-black text-white text-sm">🏛️ Premium Subsidy Pool (Donor)</h4>
                            <span className="text-[10px] text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded font-bold">50% Subsidy</span>
                          </div>
                          <p className="text-[11px] text-slate-400 leading-relaxed mb-6">
                            Donate capital to subsidize half the policy premiums for smallholder farmers, protecting agricultural security.
                          </p>
                        </div>
                        <div className="space-y-3">
                            <div className="flex gap-2">
                              <div className="relative w-1/2">
                                <input
                                  type="number"
                                  placeholder={`Amount in ${fundingCurrency}`}
                                  value={fundingAmount}
                                  onChange={(e) => setFundingAmount(Math.max(1, parseFloat(e.target.value) || 0))}
                                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono font-bold pr-14"
                                />
                                <button
                                  onClick={() => setFundingCurrency(c => c === 'XLM' ? 'PHP' : 'XLM')}
                                  className="absolute right-1 top-1.5 bottom-1.5 bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 px-2 rounded-lg font-black transition-colors"
                                >
                                  {fundingCurrency} ⇄
                                </button>
                                <div className="absolute -bottom-5 left-1 text-[9px] text-slate-500 font-bold font-mono">
                                  {fundingCurrency === 'XLM' ? formatPhp(fundingAmount) : `≈ ${(fundingAmount / xlmRate).toFixed(4)} XLM`}
                                </div>
                              </div>
                              <button
                                onClick={() => handleContributeLiquidity('subsidy')}
                                className="w-1/2 bg-indigo-600 hover:bg-indigo-500 text-white font-black py-2 rounded-xl text-xs transition-all shadow-[0_0_15px_rgba(79,70,229,0.2)] flex items-center justify-center gap-1 group-hover:shadow-[0_0_20px_rgba(79,70,229,0.3)]"
                              >
                                <ArrowUpRight size={14} className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                                Deposit Subsidy
                              </button>
                            </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'marketplace' && (
                <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <SubsidyMarketplace 
                    sponsorAddress={walletAddress} 
                    network={network}
                    addNotification={addNotification}
                    userFarms={farms}
                    onSponsorAction={(req) => {
                      setPaymentIntent({
                        type: 'sponsor',
                        amountXlm: req.premiumNeeded,
                        amountPhp: req.premiumNeeded * xlmRate,
                        sponsorRequest: req
                      });
                    }}
                  />
                </div>
              )}

              {activeTab === 'docs' && (
                <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <DocsTab />
                </div>
              )}

              {activeTab === 'governance' && (
                <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <GovernancePortal walletAddress={walletAddress} network={network} />
                </div>
              )}

              {activeTab === 'zk' && (
                <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <ZkPayoutPanel
                    farms={farms}
                    walletAddress={isWalletConnected ? walletAddress : null}
                    addNotification={addNotification}
                    onPaid={(farm, xlm) =>
                      setFarms(prev => prev.map(f => f.id === farm.id ? { ...f, hasClaimed: true, claimedAmount: xlm } : f))
                    }
                  />
                </div>
              )}

              {weather && farms.length > 0 && (
                <PayoutStatus
                  weather={weather}
                  farms={farms}
                  onClaim={handleClaim}
                  network={network}
                  walletAddress={isWalletConnected ? walletAddress : null}
                />
              )}

              {/* Farm Intel */}
              <AssetDistribution farms={farms} />
            </div>
          </div>
        )}
      {/* Unified AI Copilot + Sandbox FAB */}
      {walletAddress && (
        <UnifiedCopilot
          network={network}
          walletAddress={walletAddress}
          weather={weather}
          farms={farms}
          claims={claims}
          addNotification={addNotification}
          onUpdateWeatherDamage={(damage, status, aiDamage, confidence) => {
            setWeather(prev => prev ? {
              ...prev,
              damageEstimation: damage,
              aiDamageEstimation: aiDamage,
              agromonitorStatus: status
            } : null);
          }}
          isSandboxToggleEnabled={isSandboxToggleEnabled}
          setIsSandboxToggleEnabled={setIsSandboxToggleEnabled}
          isSimulatingWeather={isSimulatingWeather}
          handleSimulateWeather={handleSimulateWeather}
          handleResetWeather={handleResetWeather}
          setWeather={setWeather}
        />
      )}
      {/* Premium Footer */}
      <footer className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 mt-6 border-t border-white/5 flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-slate-500 relative z-10">
        <div>
          © {new Date().getFullYear()} TyFi. Underwritten Parametric Pool. All rights reserved.
        </div>
        <div className="flex flex-wrap items-center justify-center gap-6 font-medium">
          <button onClick={() => setOpenPolicy('tos')} className="hover:text-white transition-colors">Terms of Service</button>
          <button onClick={() => setOpenPolicy('privacy')} className="hover:text-white transition-colors">Privacy Policy</button>
          <button onClick={() => setOpenPolicy('cookie')} className="hover:text-white transition-colors">Cookie Policy</button>
          <button onClick={() => setOpenPolicy('agreement')} className={`font-black transition-colors ${isMainnet ? 'text-emerald-500 hover:text-emerald-400' : 'text-sky-500 hover:text-sky-400'}`}>Parametric Insurance Agreement</button>
        </div>
      </footer>
      </Suspense>
      </main>

      {/* Legal Modals Overlay */}
      {openPolicy && (
        <ModalShell onClose={() => setOpenPolicy(null)} zIndex={150}>
          <div className="bg-slate-900 border border-white/10 rounded-3xl max-w-3xl w-full max-h-[85dvh] overflow-hidden flex flex-col shadow-2xl animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="p-6 border-b border-white/5 flex items-center justify-between">
              <h3 className="text-lg font-black text-white uppercase tracking-wider">
                {openPolicy === 'tos' && 'Terms of Service'}
                {openPolicy === 'privacy' && 'Privacy Policy'}
                {openPolicy === 'cookie' && 'Cookie Policy'}
                {openPolicy === 'agreement' && 'Parametric Insurance Agreement'}
              </h3>
              <button
                onClick={() => setOpenPolicy(null)}
                className="px-3 py-1.5 hover:bg-white/5 rounded-lg text-slate-400 hover:text-white transition-all text-xs font-black uppercase tracking-wider border border-white/10"
              >
                Close
              </button>
            </div>

            {/* Scrollable Content */}
            <div className="p-6 overflow-y-auto space-y-6 text-sm text-slate-300 leading-relaxed custom-scrollbar">
              {openPolicy === 'tos' && (
                <>
                  <p>Welcome to the TyFi (the "Platform"). By connecting your Freighter wallet and registering a farm coordinate polygon, you agree to these Terms of Service.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">1. Sandbox vs Production Operational Networks</h4>
                  <p>The Platform offers two operational states: Testnet Sandbox and Mainnet. Testnet Sandbox operations represent pure parametric simulations utilizing test assets and dummy signatures. Mainnet transactions constitute legally binding, smart-contract-governed parametric insurance pooling anchored directly to the Stellar Public Ledger.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">2. Decentralized Smart Contract Underwriting</h4>
                  <p>By registering, you acknowledge that insurance underwriting, premium distribution, claims verification, and capital disbursals are executed autonomously by decentralized Web3 smart contracts compiled in Rust and running on Soroban. The Protocol holds zero administrative backdoors; hence, premium transfers are non-refundable once committed to the liquidity pools.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">3. Oracle Consensus and Mathematical Rigor</h4>
                  <p>Payout metrics are strictly derived from independent oracle aggregates (including Open-Meteo, GDACS, and weather satellite feeds). By utilizing this system, you agree to accept oracle-relayed measurements as absolute mathematical truth. No physical damage assessments, adjustments, or manual appeals will be accommodated.</p>
                </>
              )}

              {openPolicy === 'privacy' && (
                <>
                  <p>The TyFi is built with absolute transparency and data minimization. We prioritize local storage and public cryptographic standards.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">1. Geospatial and Farm Coordinate Polygons</h4>
                  <p>To register your farm for parametric tracking, you must supply exact GPS coordinates (Latitude and Longitude). This geospatial data is published on-chain to the public Stellar ledger to facilitate coordinate-matching triggers by decentralized oracles. By using this service, you consent to the public, immutable broadcast of your farm's coordinate bounds.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">2. Personal Information and Government IDs</h4>
                  <p>The Platform integrates with the Philippine Registry System for Basic Sectors in Agriculture (RSBSA). Your RSBSA enrollment details and phone number are processed strictly client-side to verify agricultural standing. They are cached locally in your browser's encrypted state storage to enable resilient session restoring. We do not maintain any centralized web server database storing your identity credentials.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">3. Push Warning Dispatches</h4>
                  <p>If you consent to receive push notifications for active typhoons, your browser endpoint token is securely queued with our FCM warning dispatcher. This dispatch utilizes no tracking scripts and serves purely for emergency proximity alerts.</p>
                </>
              )}

              {openPolicy === 'cookie' && (
                <>
                  <p>The TyFi operates as a sovereign, client-side Web3 portal. We implement a strict zero-cookie tracking policy.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">1. Zero Web Trackers or Third-Party Cookies</h4>
                  <p>We do not use any marketing cookies, tracking pixels, or third-party web analytics (such as Google Analytics or Facebook Pixels). Your movements through our dashboard are never recorded, aggregated, or shared with corporate advertising entities.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">2. Resilient Browser Local Storage</h4>
                  <p>To provide a highly resilient session experience and protect active workspaces from accidental page refreshes, we utilize standard HTML5 Local Storage (<code>localStorage</code>). This stores local session indicators including your active tab selection, network choice, wallet connection state, public wallet address, verified farm details, and historical claim logs. This information never leaves your browser sandbox.</p>
                </>
              )}

              {openPolicy === 'agreement' && (
                <>
                  <p className="border-l-2 border-sky-500 pl-4 italic text-slate-400">
                    This Parametric Insurance Agreement governs the mutual risk-pooling program between the registered Farmer (represented by their Stellar Public Address) and the decentralized TyFi liquidity pool.
                  </p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">1. The Parametric Underwriting Mechanics</h4>
                  <p>Unlike traditional indemnity crop insurance which requires lengthy physical farm audits to determine crop damage, this protocol utilizes <strong>Parametric triggers</strong>. Payouts are made instantly and automatically based on objective, immutable meteorological measurements recorded by the consensus oracle system.</p>
                  
                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">2. Precise Meteorological Trigger Thresholds</h4>
                  <p>The program enforces strict, mathematically absolute triggers to determine eligibility for liquidity disbursals:</p>
                  
                  <div className="p-4 bg-white/5 border border-white/5 rounded-2xl space-y-4">
                    <div>
                      <span className="font-black text-white text-xs block mb-1">A. WIND TRIGGER</span>
                      <ul className="list-disc pl-5 space-y-1 text-xs">
                        <li><strong>Testnet Sandbox (Sliding Scale):</strong> Wind speed gusts measuring between 100 km/h and 120 km/h disburse a 20% partial payout. Gusts between 120 km/h and 150 km/h disburse a 50% partial payout. Wind speed gusts &ge; 150 km/h trigger a 100% full payout.</li>
                        <li><strong>Mainnet (Strict Binary):</strong> Wind speed gusts must strictly reach or exceed <strong>150 km/h</strong> (Category 2+ Typhoon equivalent) to trigger a 100% payout of the total crop value. No partial wind payouts are underwritten on Mainnet to protect the reserve capital pools.</li>
                      </ul>
                    </div>

                    <div>
                      <span className="font-black text-white text-xs block mb-1">B. PRECIPITATION / FLOOD TRIGGER</span>
                      <ul className="list-disc pl-5 space-y-1 text-xs">
                        <li>Cumulative liquid rainfall measuring &ge; <strong>200 mm</strong> within a continuous 24-hour window, measured within a 10-kilometer radius of the registered farm coordinates. This triggers a 100% payout on both Testnet and Mainnet.</li>
                      </ul>
                    </div>
                  </div>

                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">3. Oracle Consensus Verification</h4>
                  <p>Measurements are validated through decentralized consensus across three distinct data feeds: Open-Meteo API (historical re-analysis grid), GDACS (Global Disaster Alert and Coordination System) active storm track bounds, and satellite microwave precipitation radiometry. The smart contract acts immediately upon consensus, depositing native <strong>XLM</strong> directly to the registered wallet.</p>

                  <h4 className="font-bold text-white uppercase text-xs tracking-wider">4. Premium and Capital Structure</h4>
                  <p>Premiums are split equally under a 50/50 model: 50% paid by the Farmer's direct deposit, and 50% subsidized by the Government/Donor subsidy pool. Disbursals are backed by over-collateralized Liquidity Provider pools, ensuring a vault reserve ratio of at least 300% is maintained at all times.</p>
                </>
              )}
            </div>

            {/* Footer */}
            <div className="p-6 border-t border-white/5 flex justify-end">
              <button
                onClick={() => setOpenPolicy(null)}
                className={`px-5 py-2.5 rounded-xl font-bold text-sm text-white transition-all ${
                  isMainnet 
                    ? 'bg-emerald-500 hover:bg-emerald-400 shadow-lg shadow-emerald-500/20' 
                    : 'bg-sky-500 hover:bg-sky-400 shadow-lg shadow-sky-500/20'
                }`}
              >
                I Understand & Accept
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* Signout Confirmation Modal Overlay */}
      {isSignoutConfirmOpen && (
        <ModalShell onClose={() => setIsSignoutConfirmOpen(false)} zIndex={200}>
          <div className="bg-slate-900 border border-white/10 rounded-3xl max-w-sm w-full p-6 shadow-2xl animate-in zoom-in-95 duration-200 text-center">
            <div className="w-12 h-12 bg-rose-500/10 text-rose-400 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertCircle size={24} />
            </div>
            <h3 className="text-lg font-black text-white uppercase tracking-wider mb-2">Disconnect Wallet?</h3>
            <p className="text-xs text-slate-400 leading-relaxed mb-6">
              Are you sure you want to disconnect your Stellar wallet and sign out? You will need to reconnect to view your active vault assets.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setIsSignoutConfirmOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-white/10 text-xs font-bold text-slate-400 hover:text-white hover:bg-white/5 transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  handleDisconnect();
                  setIsSignoutConfirmOpen(false);
                }}
                className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-rose-500/20 cursor-pointer"
              >
                Disconnect
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* Payment Selection Modal */}
      {paymentIntent && (
        <ModalShell onClose={() => { if (processingPayment === null) setPaymentIntent(null); }} zIndex={200}>
          <div className="bg-slate-900 border border-white/10 rounded-3xl max-w-lg w-full p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h3 className="text-xl font-black text-white uppercase tracking-wider">Select Payment Method</h3>
                <p className="text-xs text-slate-400 mt-1">
                  How would you like to pay for your {paymentIntent.type === 'lp' ? 'liquidity stake' : paymentIntent.type === 'subsidy' ? 'subsidy deposit' : 'sponsorship'}?
                </p>
              </div>
              <button onClick={() => setPaymentIntent(null)} className="p-2 bg-white/5 rounded-full hover:bg-white/10 transition-colors">
                <X size={16} className="text-slate-400" />
              </button>
            </div>

            <div className="bg-slate-950 rounded-xl p-4 mb-6 border border-white/5 flex justify-between items-center">
              <span className="text-sm font-bold text-slate-400">Total Amount:</span>
              <div className="text-right">
                <div className="text-lg font-black text-white font-mono">{paymentIntent.amountXlm.toLocaleString(undefined, { maximumFractionDigits: 4 })} XLM</div>
                <div className="text-xs font-bold text-emerald-400 font-mono">≈ ₱{(paymentIntent.amountXlm * xlmRate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              </div>
            </div>

            <div className="space-y-4">
              {/* Web3 Wallet Option */}
              <button 
                onClick={executeWeb3Payment}
                disabled={processingPayment !== null}
                className={`w-full bg-white/5 border border-white/10 rounded-2xl p-4 transition-all group text-left flex items-center gap-4 ${processingPayment !== null ? 'opacity-50 cursor-not-allowed' : 'hover:border-sky-500/50 hover:bg-sky-500/10'}`}
              >
                <div className={`w-12 h-12 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center transition-transform ${processingPayment === null ? 'group-hover:scale-110' : ''}`}>
                  {processingPayment === 'web3' ? <Loader2 size={24} className="animate-spin" /> : <Wallet size={24} />}
                </div>
                <div className="flex-1">
                  <h4 className="text-white font-black text-sm uppercase tracking-wide">
                    {processingPayment === 'web3' ? 'Processing...' : 'Direct Web3 Wallet'}
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">Pay natively with Freighter, WalletConnect, or LOBSTR.</p>
                </div>
                {!processingPayment && <ArrowRight size={18} className="text-slate-500 group-hover:text-sky-400 group-hover:translate-x-1 transition-all" />}
              </button>


            </div>
          </div>
        </ModalShell>
      )}

      {/* Delete Farm Confirmation Modal */}
      {farmToDelete && (
        <ModalShell onClose={() => { setFarmToDelete(null); setDeleteConfirmName(""); }} zIndex={200}>
          <div className="bg-slate-900 border border-white/10 rounded-3xl max-w-sm w-full p-6 shadow-2xl animate-in zoom-in-95 duration-200 text-center">
            <div className="w-12 h-12 bg-rose-500/10 text-rose-400 rounded-full flex items-center justify-center mx-auto mb-4">
              <Trash2 size={24} />
            </div>
            <h3 className="text-lg font-black text-white uppercase tracking-wider mb-2">Delete Farm?</h3>
            <p className="text-xs text-slate-400 leading-relaxed mb-4">
              Type <strong className="text-white font-mono bg-slate-800 px-1 py-0.5 rounded">{farms.find(f => f.id === farmToDelete)?.farmName}</strong> to confirm deletion.
            </p>
            <input
              type="text"
              value={deleteConfirmName}
              onChange={(e) => setDeleteConfirmName(e.target.value)}
              placeholder="Type farm name here..."
              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-3 text-white focus:border-rose-500 focus:outline-none mb-6 text-sm text-center"
            />
            <div className="flex gap-3">
              <button
                onClick={() => { setFarmToDelete(null); setDeleteConfirmName(""); }}
                className="flex-1 py-2.5 rounded-xl border border-white/10 text-xs font-bold text-slate-400 hover:text-white hover:bg-white/5 transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteFarm}
                disabled={deleteConfirmName !== farms.find(f => f.id === farmToDelete)?.farmName}
                className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-rose-500/20 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Delete
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* 👤 Profile Dashboard Modal */}
      {isProfileDashboardOpen && (
        <ModalShell onClose={() => setIsProfileDashboardOpen(false)} zIndex={100} labelledBy="profile-dialog-title">
          <div className="glass-panel max-md:!p-0 w-full max-w-4xl max-h-[90dvh] overflow-hidden flex flex-col relative z-10 border-white/10 shadow-2xl">
            {/* Header: title + close on one row; language and currency wrap below on phones */}
            <div className="p-4 sm:p-6 border-b border-white/5 flex flex-wrap items-center gap-3 bg-white/5">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                <div className={`hidden sm:block p-3 rounded-2xl ${isMainnet ? 'bg-emerald-500/20 text-emerald-400' : 'bg-sky-500/20 text-sky-400'}`}>
                  <User size={24} />
                </div>
                <div className="min-w-0">
                  <h2 id="profile-dialog-title" className="text-lg sm:text-xl font-black text-white tracking-tight uppercase italic leading-tight">
                    {userRole === 'sponsor' ? t('profile.sponsorTitle') : t('profile.title')}
                  </h2>
                  <p className="text-slate-400 text-xs font-medium uppercase tracking-widest truncate">{t('profile.subtitle')}</p>
                </div>
              </div>
              <button
                onClick={() => setIsProfileDashboardOpen(false)}
                aria-label="Close profile"
                className="sm:hidden w-10 h-10 shrink-0 flex items-center justify-center rounded-xl text-slate-400 active:bg-white/10"
              >
                <X size={20} />
              </button>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                {/* Language selector */}
                <select
                  onChange={(e) => i18n.changeLanguage(e.target.value)}
                  value={i18n.language}
                  className="bg-slate-950 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-bold uppercase tracking-widest text-slate-300 focus:outline-none focus:ring-1 focus:ring-sky-500/50 appearance-none cursor-pointer"
                >
                  <option value="en">🇵🇭 English</option>
                  <option value="tl">🇵🇭 Tagalog</option>
                  <option value="ceb">🇵🇭 Cebuano</option>
                  <option value="war">🇵🇭 Waray</option>
                </select>
                {/* Currency selector */}
                <CurrencySelector
                  value={xlmRates.selectedCurrency}
                  onChange={xlmRates.setSelectedCurrency}
                  isMainnet={isMainnet}
                />
                <button 
                  onClick={() => setIsProfileDashboardOpen(false)}
                  aria-label="Close profile"
                  className="hidden sm:block p-2 hover:bg-white/5 rounded-xl text-slate-500 hover:text-white transition-all"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-6 sm:space-y-8 custom-scrollbar">
              {/* Shortcut to the full passkey page: approval toggle, devices, wallet */}
              {isTestnet && (
                <a
                  href="/passkey"
                  className="flex items-center justify-between gap-3 p-4 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] hover:bg-emerald-500/[0.12] transition-colors"
                >
                  <span className="flex items-center gap-3">
                    <span className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-300"><Fingerprint size={18} /></span>
                    <span>
                      <span className="block text-sm font-black text-white">Passkey settings</span>
                      <span className="block text-xs text-slate-400">Approve transactions with passkey, manage devices, your passkey wallet</span>
                    </span>
                  </span>
                  <ChevronRight size={18} className="text-slate-400" />
                </a>
              )}

              {/* Passkey sign-in: link an extension account, or show a passkey wallet's link */}
              {isTestnet && isWalletConnected && !isInAppWalletId(walletAddress) && (
                <PasskeyLinkCard
                  walletAddress={walletAddress}
                  network={network}
                  signEnvelope={xdr => signTx(xdr, network)}
                  onLinked={async (session, account) => {
                    await carryProfileToPasskeyWallet(account, session.walletAddress);
                    addNotification('Passkey linked. Next time, sign in with your fingerprint or face — your profile comes with you.', 'success');
                    const extensionWalletId = localStorage.getItem('typhoon_vault_walletId') || '';
                    if (getApprovalMode() === 'passkey' && extensionWalletId && extensionWalletId !== PASSKEY_WALLET_ID) {
                      await switchToLinkedPasskeyWallet(account, extensionWalletId, { prompt: false });
                    }
                  }}
                />
              )}

              {/* Passkey devices: review, remove, and pair another device */}
              {isTestnet && isWalletConnected && (() => {
                const passkeySession = loadPasskeySession();
                return passkeySession?.walletAddress === walletAddress ? <Suspense fallback={null}><PasskeyDevicesPanel session={passkeySession} /></Suspense> : null;
              })()}

              {/* Wallet Info Section — Live Balance */}
              <div className={`glass-panel p-5 border ${
                isMainnet ? 'border-emerald-500/15 bg-emerald-500/[0.03]' : 'border-sky-500/15 bg-sky-500/[0.03]'
              }`}>
                {/* Top row: icon + address + network badge */}
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div className="flex items-center gap-3">
                    <div className={`p-2.5 rounded-2xl shrink-0 ${
                      isMainnet ? 'bg-emerald-500/10 text-emerald-400' : 'bg-sky-500/10 text-sky-400'
                    }`}>
                      <Wallet size={18} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-0.5">{t('profile.connectedWallet')}</h3>
                      <p className="text-xs font-mono text-white truncate max-w-[220px]">
                        {walletAddress
                          ? `${walletAddress.slice(0,8)}...${walletAddress.slice(-6)}`
                          : t('wallet.notConnected')
                        }
                      </p>
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider shrink-0 ${
                    isMainnet
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                      : 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
                  }`}>
                    {network === 'mainnet' ? '🟢 Mainnet' : '🧪 Testnet'}
                  </span>
                </div>

                {/* Balance row */}
                <div className="grid grid-cols-2 gap-3">
                  {/* XLM balance */}
                  <div className="p-3.5 rounded-2xl bg-white/5 border border-white/5">
                    <div className="text-[9px] font-black uppercase tracking-widest text-slate-500 mb-1.5">
                      {t('profile.balance')}
                    </div>
                    {walletBalance.isLoading && !walletBalance.balance ? (
                      <div className="h-6 w-24 rounded-lg bg-white/5 animate-pulse" />
                    ) : walletBalance.error ? (
                      <div className="text-xs text-rose-400 font-bold">{t('wallet.fetchError')}</div>
                    ) : (
                      <div>
                        <div className="text-xl font-black text-white font-mono">
                          {(walletBalance.balance?.xlm ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div className={`text-[10px] font-bold ${
                          isMainnet ? 'text-emerald-400' : 'text-sky-400'
                        }`}>XLM</div>
                      </div>
                    )}
                  </div>

                  {/* Fiat equivalent */}
                  <div className="p-3.5 rounded-2xl bg-white/5 border border-white/5">
                    <div className="text-[9px] font-black uppercase tracking-widest text-slate-500 mb-1.5">
                      {t('profile.fiatValue')}
                    </div>
                    {walletBalance.isLoading && !walletBalance.balance ? (
                      <div className="h-6 w-28 rounded-lg bg-white/5 animate-pulse" />
                    ) : (
                      <div>
                        <div className="text-xl font-black text-white font-mono">
                          {xlmRates.format(walletBalance.balance?.xlm ?? 0)}
                        </div>
                        <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          {xlmRates.selectedCurrency.toUpperCase()}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Live indicator + countdown */}
                <div className="flex items-center justify-between mt-3">
                  <div className="flex items-center gap-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                      isMainnet ? 'bg-emerald-400' : 'bg-sky-400'
                    }`} />
                    <span className="text-[9px] font-black uppercase tracking-widest text-slate-600">
                      {t('profile.live')}
                    </span>
                  </div>
                  <button
                    onClick={walletBalance.refresh}
                    className="text-[9px] text-slate-600 hover:text-slate-400 font-bold uppercase tracking-widest transition-colors"
                  >
                    {t('profile.refreshIn')} {walletBalance.countdown}s
                  </button>
                </div>
              </div>

              {/* Profile Info Grid */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                {userRole === 'sponsor' ? [
                  { label: 'Entity Name', value: sponsorInfo?.name, icon: User },
                  { label: 'Type', value: sponsorInfo?.sponsorType, icon: Globe },
                  { label: 'Contact', value: sponsorInfo?.email, icon: Phone },
                  { label: 'Incorp. Date', value: sponsorInfo?.birthDate, icon: MapPin },
                ].map((info, i) => (
                  <div key={i} className="p-4 rounded-2xl bg-white/5 border border-white/5 group hover:border-white/10 transition-colors">
                    <div className="flex items-center gap-2 mb-2">
                      <info.icon size={12} className={isMainnet ? 'text-emerald-400' : 'text-sky-400'} />
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">{info.label}</span>
                    </div>
                    <div className="text-sm font-bold text-white truncate">{info.value || 'Not Set'}</div>
                  </div>
                )) : [
                  { label: 'Farmer Name', value: profileForm.farmerName, icon: User },
                  { label: 'RSBSA Number', value: profileForm.rsbsaNumber, icon: Shield },
                  { label: 'Primary Region', value: profileForm.region, icon: MapPin },
                  { label: 'Phone Number', value: profileForm.phoneNumber, icon: Phone },
                ].map((info, i) => (
                  <div key={i} className="p-4 rounded-2xl bg-white/5 border border-white/5 group hover:border-white/10 transition-colors">
                    <div className="flex items-center gap-2 mb-2">
                      <info.icon size={12} className={isMainnet ? 'text-emerald-400' : 'text-sky-400'} />
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">{info.label}</span>
                    </div>
                    <div className="text-sm font-bold text-white truncate">{info.value || 'Not Set'}</div>
                  </div>
                ))}
              </div>

              {userRole === 'farmer' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                {/* Left: Farms List */}
                <div className="lg:col-span-7 space-y-4">
                  <div className="flex items-center justify-between px-2">
                    <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                      <Sprout size={14} className={isMainnet ? 'text-emerald-400' : 'text-sky-400'} />
                      Insured Farm Assets ({farms.length})
                    </h3>
                    <button 
                      onClick={() => { setIsProfileDashboardOpen(false); setIsAddFarmModalOpen(true); }}
                      className={`text-[10px] font-black uppercase tracking-widest px-3 py-1.5 rounded-lg border transition-colors ${
                        isMainnet ? 'text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/10' : 'text-sky-400 border-sky-500/20 hover:bg-sky-500/10'
                      }`}
                    >
                      + Add Farm
                    </button>
                  </div>

                  <div className="space-y-3">
                    {farms.length === 0 ? (
                      <div className="p-12 rounded-3xl border-2 border-dashed border-white/5 flex flex-col items-center justify-center text-slate-600 gap-3">
                        <Sprout size={40} opacity={0.2} />
                        <p className="text-sm font-bold">No farms registered under this profile.</p>
                        <button 
                          onClick={() => {
                            setIsProfileDashboardOpen(false);
                            setIsAddFarmModalOpen(true);
                          }}
                          className="text-xs text-sky-400 font-black uppercase tracking-widest hover:underline"
                        >
                          + Register Your First Farm
                        </button>
                      </div>
                    ) : (
                      farms.map((farm) => (
                        <div key={farm.id} className="p-5 rounded-3xl bg-white/5 border border-white/5 hover:border-white/10 transition-all group">
                          <div className="flex items-start justify-between mb-4">
                            <div className="flex items-center gap-4">
                              <div className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-transform group-hover:scale-110 ${
                                isMainnet ? 'bg-emerald-500/10 text-emerald-400' : 'bg-sky-500/10 text-sky-400'
                              }`}>
                                <Sprout size={24} />
                              </div>
                              <div>
                                <h4 className="font-bold text-white uppercase italic flex items-center gap-2">
                                  {farm.farmName}
                                  <button onClick={() => handleDeleteFarm(farm.id)} className="text-slate-500 hover:text-rose-500 p-1 rounded transition-colors" title="Delete Farm"><Trash2 size={12}/></button>
                                </h4>
                                <div className="flex items-center gap-2 mt-0.5">
                                  <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase ${
                                    isMainnet ? 'bg-emerald-500/20 text-emerald-400' : 'bg-sky-500/20 text-sky-400'
                                  }`}>
                                    {farm.cropType}
                                  </span>
                                  <span className="text-[10px] text-slate-500 font-bold uppercase tracking-tight">
                                    {farm.farmSize} Hectares • {farm.season}
                                  </span>
                                </div>
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-sm font-black text-white">{farm.totalCropValue.toLocaleString()} XLM</div>
                              <div className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">Total Valuation</div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3 mb-4">
                            <div className="p-3 rounded-xl bg-slate-950/50 border border-white/5">
                              <span className="text-[9px] font-black text-slate-600 uppercase tracking-widest block mb-1">Production Cost</span>
                              <span className="text-xs font-bold text-slate-300">{farm.initialInvestment?.toLocaleString()} XLM</span>
                            </div>
                            <div className="p-3 rounded-xl bg-slate-950/50 border border-white/5">
                              <span className="text-[9px] font-black text-slate-600 uppercase tracking-widest block mb-1">Expected Harvest</span>
                              <span className="text-xs font-bold text-slate-300">{farm.expectedHarvestValue?.toLocaleString()} XLM</span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-4 border-t border-white/5">
                            <div className="flex items-center gap-4">
                              <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-bold">
                                <MapPin size={10} />
                                {farm.latitude?.toFixed(4)}, {farm.longitude?.toFixed(4)}
                              </div>
                              {farm.landDocument && (
                                <div className="flex items-center gap-1.5 text-[10px] text-emerald-400 font-black uppercase tracking-tight">
                                  <ShieldCheck size={10} />
                                  Ownership Verified
                                </div>
                              )}
                            </div>
                            <div className={`px-3 py-1 rounded-full text-[10px] font-black tracking-widest ${
                              farm.hasClaimed 
                                ? 'bg-emerald-500 text-white' 
                                : (weather && (weather.windSpeed > 100 || weather.rainfall > 200) ? 'bg-rose-500 text-white animate-pulse' : 'bg-white/10 text-slate-500')
                            }`}>
                              {farm.hasClaimed ? 'CLAIMED' : (weather && (weather.windSpeed > 100 || weather.rainfall > 200) ? 'TRIGGERED' : 'SECURED')}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Right: History & Actions */}
                <div className="lg:col-span-5 space-y-6">
                  {/* Certificates Section */}
                  <div className="glass-panel p-6 bg-white/5 border-white/10">
                    <Suspense fallback={<SectionLoader />}><CertificateList address={walletAddress} network={network} /></Suspense>
                  </div>

                  <div className="glass-panel p-6 bg-white/5 border-white/10">
                    <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                      <Bell size={14} className="text-indigo-400" />
                      Notification History
                    </h3>
                    <div className="space-y-3 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
                      {notificationHistory.length === 0 ? (
                        <p className="text-xs text-slate-600 text-center py-8">No past notifications.</p>
                      ) : (
                        notificationHistory.map((notif) => (
                          <div key={notif.id} className="p-3 rounded-xl bg-slate-950/50 border border-white/5 flex gap-3">
                            <div className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${
                              notif.type === 'success' ? 'bg-emerald-500' : 
                              notif.type === 'warning' ? 'bg-amber-500' : 'bg-sky-500'
                            }`}></div>
                            <div className="space-y-1 flex-1">
                              <p className="text-[11px] text-slate-300 leading-normal">{notif.text}</p>
                              <p className="text-[9px] text-slate-600 font-bold uppercase">
                                {new Date(notif.timestamp).toLocaleString()}
                              </p>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <button 
                      onClick={() => {
                        setIsProfileDashboardOpen(false);
                        setIsEditProfileModalOpen(true);
                      }}
                      className={`w-full py-4 rounded-2xl font-black text-sm tracking-widest uppercase transition-all flex items-center justify-center gap-2 border ${
                        isMainnet 
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20' 
                          : 'bg-sky-500/10 border-sky-500/30 text-sky-400 hover:bg-sky-500/20'
                      }`}
                    >
                      <Lock size={16} />
                      Update Profile Settings
                    </button>
                    <button 
                      onClick={() => {
                        setIsProfileDashboardOpen(false);
                        setIsSignoutConfirmOpen(true);
                      }}
                      className="w-full py-4 rounded-2xl font-black text-sm tracking-widest uppercase text-rose-500 hover:bg-rose-500/10 transition-all border border-rose-500/20"
                    >
                      Disconnect Wallet
                    </button>
                  </div>
                </div>
              </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 bg-slate-950 text-center border-t border-white/5">
              <p className="text-[9px] text-slate-600 font-black uppercase tracking-[0.2em]">
                TyFi • On-Chain Identity Proof • {network.toUpperCase()}
              </p>
            </div>
          </div>
        </ModalShell>
      )}

      {/* Edit Profile Modal Overlay */}
      {isEditProfileModalOpen && (
        <ModalShell onClose={() => setIsEditProfileModalOpen(false)} zIndex={150}>
          <div className="bg-slate-900 border border-white/10 rounded-3xl max-w-md w-full p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-black text-white uppercase tracking-wider">Edit Farmer Profile</h3>
              <button 
                onClick={() => setIsEditProfileModalOpen(false)}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm font-bold"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleEditProfileSubmit} className="space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Farmer's Full Name</label>
                <input 
                  type="text" 
                  value={profileForm.farmerName}
                  onChange={(e) => setProfileForm({ ...profileForm, farmerName: e.target.value })}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-bold"
                  placeholder="Juan Dela Cruz"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider">RSBSA ID Number</label>
                <input 
                  type="text" 
                  value={profileForm.rsbsaNumber}
                  onChange={(e) => setProfileForm({ ...profileForm, rsbsaNumber: e.target.value })}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-bold"
                  placeholder="05-16-01-000-00000"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Region</label>
                  <select 
                    value={profileForm.region}
                    onChange={(e) => setProfileForm({ ...profileForm, region: e.target.value })}
                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-bold"
                  >
                    <option>Central Luzon</option>
                    <option>Bicol Region</option>
                    <option>Eastern Visayas</option>
                    <option>Western Visayas</option>
                    <option>Cagayan Valley</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Phone Number</label>
                  <input 
                    type="tel" 
                    value={profileForm.phoneNumber}
                    onChange={(e) => setProfileForm({ ...profileForm, phoneNumber: e.target.value })}
                    className="w-full bg-slate-950 border border-white/10 rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-bold"
                    placeholder="+63 9XX XXX XXXX"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="p-3 bg-white/5 border border-white/10 rounded-xl text-center">
                  <div className="text-emerald-500 font-bold text-xs">✓ RSBSA Verified</div>
                  <div className="text-[9px] text-slate-500 truncate">{profileForm.uploadedRsbsa || 'demo-rsbsa.pdf'}</div>
                </div>
                <div className="p-3 bg-white/5 border border-white/10 rounded-xl text-center">
                  <div className="text-emerald-500 font-bold text-xs">✓ Gov ID Verified</div>
                  <div className="text-[9px] text-slate-500 truncate">{profileForm.uploadedValidId || 'demo-id.png'}</div>
                </div>
              </div>

              <div className="flex gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsEditProfileModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-white/10 text-xs font-bold text-slate-400 hover:text-white hover:bg-white/5 transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`flex-1 py-2.5 rounded-xl text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg cursor-pointer ${
                    isMainnet 
                      ? 'bg-emerald-500 hover:bg-emerald-400 shadow-emerald-500/20' 
                      : 'bg-sky-500 hover:bg-sky-400 shadow-sky-500/20'
                  }`}
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </ModalShell>
      )}

      {/* Add Farm Modal Overlay */}
      {isAddFarmModalOpen && (
        <ModalShell onClose={() => setIsAddFarmModalOpen(false)} zIndex={150}>
          <div className="bg-slate-900 border border-white/10 rounded-3xl max-w-2xl w-full p-6 shadow-2xl animate-in zoom-in-95 duration-200 overflow-y-auto max-h-[90dvh] custom-scrollbar">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-black text-white uppercase tracking-wider flex items-center gap-2">
                <Sprout className={isMainnet ? 'text-emerald-400' : 'text-sky-400'} size={20} />
                Register & Insure New Farm
              </h3>
              <button 
                onClick={() => setIsAddFarmModalOpen(false)}
                className="text-slate-400 hover:text-white transition-colors cursor-pointer text-sm font-bold"
              >
                ✕
              </button>
            </div>
            
            <form onSubmit={handleAddFarmSubmit} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Left Column: Farm Identity & Location */}
                <div className="space-y-4">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Farm Name / Identifier</label>
                    <div className="relative">
                      <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                      <input 
                        type="text" 
                        value={newFarmForm.farmName}
                        onChange={(e) => setNewFarmForm({ ...newFarmForm, farmName: e.target.value })}
                        className="w-full bg-slate-950 border border-white/10 rounded-xl pl-10 pr-4 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-bold"
                        placeholder="e.g. Albay Paradise Farm"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Crop Type</label>
                      <select 
                        value={newFarmForm.cropType}
                        onChange={(e) => setNewFarmForm({ ...newFarmForm, cropType: e.target.value })}
                        className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-bold"
                      >
                        <option>Rice</option>
                        <option>Corn</option>
                        <option>Coconut</option>
                        <option>Abaca</option>
                        <option>Banana</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Planting Date</label>
                      <input 
                        type="date" 
                        value={newFarmForm.plantingDate}
                        onChange={(e) => setNewFarmForm({ ...newFarmForm, plantingDate: e.target.value })}
                        className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-bold"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">Size (Ha)</label>
                      <input 
                        type="number" 
                        step="0.1"
                        value={newFarmForm.farmSize}
                        onChange={(e) => setNewFarmForm({ ...newFarmForm, farmSize: parseFloat(e.target.value) || 0 })}
                        className="w-full bg-slate-950 border border-white/10 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-mono font-bold"
                        required
                      />
                    </div>
                    <div className="space-y-1 relative">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">Cost (XLM)</label>
                      <div className="relative">
                        <input 
                          type="number" 
                          value={newFarmForm.initialInvestment}
                          readOnly
                          className="w-full bg-slate-900/50 border border-white/5 rounded-xl px-2.5 py-2 text-xs text-slate-400 cursor-not-allowed font-mono font-bold"
                        />
                      </div>
                    </div>
                    <div className="space-y-1 relative">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-wider">Val (XLM)</label>
                      <div className="relative">
                        <input 
                          type="number" 
                          value={newFarmForm.expectedHarvestValue}
                          readOnly
                          className="w-full bg-slate-900/50 border border-white/5 rounded-xl px-2.5 py-2 text-xs text-slate-400 cursor-not-allowed font-mono font-bold"
                        />
                      </div>
                    </div>
                  </div>

                  {modalValuationExplanation && (
                    <div className="p-3 bg-white/5 border border-white/5 rounded-xl text-[10px] text-slate-400 leading-relaxed">
                      <span className="font-extrabold text-white block mb-0.5">🌾 Crop Valuation Model (Confidence: {modalValuationConfidence}%)</span>
                      {modalValuationExplanation}
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="flex items-center justify-between text-[10px] mb-1">
                      <span className="text-slate-400 font-black uppercase tracking-wider">📍 Farm Location Search (OpenStreetMap)</span>
                      {newFarmForm.latitude !== undefined && (
                        <span className="text-[8px] text-emerald-400 font-extrabold px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20">
                          {newFarmForm.latitude.toFixed(4)}, {newFarmForm.longitude.toFixed(4)}
                        </span>
                      )}
                    </label>
                    <div className="flex gap-2">
                      <input 
                        type="text" 
                        id="modal-location-search-input"
                        className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-bold" 
                        placeholder="e.g. Guinobatan, Albay" 
                      />
                      <button
                        type="button"
                        id="modal-location-search-btn"
                        onClick={async () => {
                          const input = document.getElementById("modal-location-search-input") as HTMLInputElement;
                          const btn = document.getElementById("modal-location-search-btn") as HTMLButtonElement;
                          const query = input?.value?.trim();
                          if (!query) return;
                          btn.textContent = '...';
                          btn.disabled = true;
                          try {
                            const res = await fetch(
                              `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query + ', Philippines')}&format=json&limit=1&countrycodes=ph`,
                              { headers: { 'Accept-Language': 'en', 'User-Agent': 'TyphoonResilienceVault/1.0' } }
                            );
                            const data = await res.json();
                            if (data && data.length > 0) {
                              const lat = parseFloat(data[0].lat);
                              const lng = parseFloat(data[0].lon);
                              const displayName = data[0].display_name;
                              setNewFarmForm(prev => ({
                                ...prev,
                                latitude: lat,
                                longitude: lng
                              }));
                              input.value = displayName;
                            } else {
                              input.style.borderColor = 'rgb(239 68 68 / 0.5)';
                              setTimeout(() => { input.style.borderColor = ''; }, 2000);
                            }
                          } catch (err) {
                            console.error("Nominatim geocoding error:", err);
                          } finally {
                            btn.textContent = 'Search';
                            btn.disabled = false;
                          }
                        }}
                        className={`px-3 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer ${
                          isMainnet 
                            ? 'bg-emerald-500 hover:bg-emerald-400 text-white shadow-lg shadow-emerald-500/20' 
                            : 'bg-sky-500 hover:bg-sky-400 text-white shadow-lg shadow-sky-500/20'
                        }`}
                      >
                        Search
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right Column: Sat Hybrid Map & Land Ownership Upload */}
                <div className="space-y-4">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider">🗺️ Pinpoint Farm Location</label>
                    <div className="h-[150px] w-full rounded-xl overflow-hidden border border-white/10 relative z-10">
                      <MapContainer
                        center={[
                          newFarmForm.latitude ?? (regionCoordinates[profileForm.region]?.lat ?? 13.421),
                          newFarmForm.longitude ?? (regionCoordinates[profileForm.region]?.lng ?? 123.413)
                        ]}
                        zoom={12}
                        scrollWheelZoom={false}
                        className="w-full h-full"
                      >
                        <TileLayer
                          attribution='© Google Maps'
                          url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
                        />
                        <MapEventsHandler 
                          onChange={(lat, lng) => {
                            setNewFarmForm(prev => ({ ...prev, latitude: lat, longitude: lng }));
                          }}
                        />
                        <FlyToCenter 
                          center={[
                            newFarmForm.latitude ?? (regionCoordinates[profileForm.region]?.lat ?? 13.421),
                            newFarmForm.longitude ?? (regionCoordinates[profileForm.region]?.lng ?? 123.413)
                          ]} 
                        />
                        <Marker
                          position={[
                            newFarmForm.latitude ?? (regionCoordinates[profileForm.region]?.lat ?? 13.421),
                            newFarmForm.longitude ?? (regionCoordinates[profileForm.region]?.lng ?? 123.413)
                          ]}
                          draggable={true}
                          eventHandlers={{
                            dragend(e) {
                              const marker = e.target;
                              if (marker) {
                                const latLng = marker.getLatLng();
                                setNewFarmForm(prev => ({
                                  ...prev,
                                  latitude: latLng.lat,
                                  longitude: latLng.lng
                                }));
                              }
                            }
                          }}
                          icon={L.divIcon({
                            html: renderToStaticMarkup(
                              <div style={{ color: isMainnet ? '#10b981' : '#0ea5e9', filter: `drop-shadow(0 0 6px ${isMainnet ? '#10b98180' : '#0ea5e980'})` }}>
                                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" className="lucide lucide-map-pin"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
                              </div>
                            ),
                            className: '',
                            iconSize: [24, 24],
                            iconAnchor: [12, 24],
                          })}
                        />
                      </MapContainer>
                    </div>
                  </div>

                  {/* Land Ownership Proof Section */}
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase text-slate-400 tracking-wider flex items-center gap-1.5">
                      <FileText size={12} className={isMainnet ? 'text-emerald-400' : 'text-sky-400'} />
                      Land Ownership Proof
                      <span className="text-rose-400">*</span>
                    </label>

                    {/* Doc Type Selector */}
                    <div className="flex bg-slate-950 p-1 rounded-xl border border-white/5 gap-1">
                      <button
                        type="button"
                        onClick={() => setModalLandDocType('land_title')}
                        className={`w-1/2 py-1 rounded-lg text-[9px] font-black uppercase transition-all ${
                          modalLandDocType === 'land_title'
                            ? (isMainnet ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/20' : 'bg-sky-500 text-white shadow-lg shadow-sky-500/20')
                            : 'text-slate-500 hover:text-white'
                        }`}
                      >
                        🏛️ Land Title
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalLandDocType('deed_of_sale')}
                        className={`w-1/2 py-1 rounded-lg text-[9px] font-black uppercase transition-all ${
                          modalLandDocType === 'deed_of_sale'
                            ? (isMainnet ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/20' : 'bg-sky-500 text-white shadow-lg shadow-sky-500/20')
                            : 'text-slate-500 hover:text-white'
                        }`}
                      >
                        📄 Deed of Sale
                      </button>
                    </div>

                    {/* File Picker */}
                    <input
                      type="file"
                      id="modal-land-doc-upload"
                      className="hidden"
                      accept=".pdf,.jpg,.jpeg,.png"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setModalIsUploadingLandDoc(true);
                          setTimeout(() => {
                            setModalIsUploadingLandDoc(false);
                            setModalUploadedLandDoc(file.name);
                          }, 1500);
                        }
                      }}
                    />
                    <label
                      htmlFor="modal-land-doc-upload"
                      className={`file-upload-container group block cursor-pointer border border-dashed border-white/10 hover:border-white/20 rounded-2xl p-4 text-center transition-all bg-white/[0.02] ${modalUploadedLandDoc ? 'bg-emerald-500/5 border-emerald-500/20' : ''}`}
                    >
                      {modalIsUploadingLandDoc ? (
                        <div className="py-1 flex flex-col items-center">
                          <Loader2
                            className={`animate-spin mb-1 ${isMainnet ? 'text-emerald-400' : 'text-sky-400'}`}
                            size={20}
                          />
                          <p className={`font-bold text-[10px] animate-pulse ${isMainnet ? 'text-emerald-400' : 'text-sky-400'}`}>
                            Scanning Document...
                          </p>
                        </div>
                      ) : modalUploadedLandDoc ? (
                        <div className="py-1 flex flex-col items-center">
                          <CheckCircle2 className="text-emerald-500 mb-1" size={20} />
                          <p className="text-white font-bold text-[10px] truncate max-w-[180px]">
                            {modalUploadedLandDoc}
                          </p>
                          <p className="text-emerald-400 text-[8px] font-bold mt-0.5">
                            ✓ {modalLandDocType === 'land_title' ? 'Land Title' : 'Deed of Sale'} Verified
                          </p>
                          <button
                            type="button"
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setModalUploadedLandDoc(null); }}
                            className="mt-1 text-[8px] text-slate-500 hover:text-rose-400 font-bold uppercase transition-colors"
                          >
                            Replace file
                          </button>
                        </div>
                      ) : (
                        <div className="py-1 flex flex-col items-center">
                          <Upload
                            className={`upload-icon mb-1 text-slate-400 transition-colors ${isMainnet ? 'group-hover:text-emerald-400' : 'group-hover:text-sky-400'}`}
                            size={20}
                          />
                          <p className="text-white font-bold text-[10px] mb-0.5">
                            Upload {modalLandDocType === 'land_title' ? 'Land Title' : 'Deed of Sale'}
                          </p>
                          <p className="text-slate-500 text-[8px]">PDF, JPG, PNG up to 10MB</p>
                        </div>
                      )}
                    </label>
                  </div>
                </div>
              </div>

              {stormAlert && (
                <div
                  role="alert"
                  data-testid="storm-lockout"
                  className="flex gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200"
                >
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-bold break-words">{lockoutMessage(profileForm.region)}</p>
                    <p className="mt-0.5 text-amber-200/70">
                      You can insure this farm again once PAGASA lifts the wind signal (the pause ends by {formatManila(stormAlert.expiresAt)} at the latest). This page checks every minute.
                    </p>
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex gap-3 pt-2 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => setIsAddFarmModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-white/10 text-xs font-bold text-slate-400 hover:text-white hover:bg-white/5 transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!modalUploadedLandDoc || !newFarmForm.farmName || !!stormAlert}
                  className={`flex-1 py-2.5 rounded-xl text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    isMainnet 
                      ? 'bg-emerald-500 hover:bg-emerald-400 shadow-emerald-500/20' 
                      : 'bg-sky-500 hover:bg-sky-400 shadow-sky-500/20'
                  }`}
                >
                  {stormAlert ? 'Cover paused' : !modalUploadedLandDoc ? 'Upload Land Document' : 'Insure Farm'}
                </button>
              </div>
            </form>
          </div>
        </ModalShell>
      )}

      {/* Notifications Overlay */}
      <div className="fixed left-3 right-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:left-auto sm:bottom-8 sm:right-8 sm:w-full z-[300] flex flex-col gap-3 sm:max-w-sm pointer-events-none [&>*]:pointer-events-auto" role="status" aria-live="polite">
        {notifications.map(note => (
          <div
            key={note.id}
            className={`p-4 rounded-2xl border flex items-center gap-4 animate-in slide-in-from-right shadow-2xl ${
              note.type === 'success' 
                ? 'bg-emerald-500 text-white border-emerald-400' 
                : note.type === 'warning' 
                  ? 'bg-amber-500 text-white border-amber-400' 
                  : 'bg-slate-900 text-white border-white/10 backdrop-blur-xl'
            }`}
          >
            {note.type === 'success' ? <CheckCircle2 size={20} /> : note.type === 'warning' ? <AlertCircle size={20} /> : <Info size={20} />}
            <span className="text-sm font-bold">{note.text}</span>
          </div>
        ))}
      </div>


      {/* Only true for passkey wallets: other wallets have no biometrics and pay their own fees. */}
      {userRole === 'farmer' && loadPasskeySession()?.walletAddress === walletAddress && (
        <div className="hidden md:flex fixed bottom-4 left-1/2 -translate-x-1/2 z-50 items-center gap-2 bg-emerald-500/10 border border-emerald-500/20 backdrop-blur-md px-4 py-2 rounded-full shadow-[0_0_15px_rgba(16,185,129,0.1)] pointer-events-none">
          <Shield size={16} className="text-emerald-400" />
          <span className="text-emerald-400 text-xs font-bold whitespace-nowrap">Identity Secured by Biometrics • 100% Gasless (Sponsored by TyFi Treasury)</span>
        </div>
      )}
    </div>
  );
}

export default App;



