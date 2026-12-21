import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import admin from 'firebase-admin';
import dotenv from 'dotenv';
import axios from 'axios';
import * as cheerio from 'cheerio';
import jwt from 'jsonwebtoken';
import { logEvent } from './logger';
import { generateCertificate } from './certificateService';
import { handleIncomingSms, sendSms } from './smsHandler';
import { safeInitiatePayout } from './payoutService';
import { getXlmRates } from './pdax';
import { supabase } from './supabase';
import { oracleRouter } from './oracle';
import { createPasskeyRouter } from './passkey/router';
import { calculateBondYield } from './bondService';
import { flushOfflineQueue } from './offlineQueue';
import { executeMicroloanPipeline } from './loanService';
import { captureGeminiGeneration, createAiTraceId } from './aiObservability';
import { logPostHog } from './posthogLogs';

dotenv.config();

export const app = express();

// Render (and most PaaS) sit behind one reverse proxy hop. Trusting it makes
// req.ip the real client IP, so per-IP rate limits apply per user instead of
// to everyone sharing the proxy address.
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));

// ── CORS: only allow known frontend origins ────────────────────────────────
// Extra origins (e.g. preview deployments) can be added via a comma-separated CORS_ORIGINS env var.
const ALLOWED_ORIGINS = [
  'https://www.tyfi.site',
  'https://tyfi.site',
  'https://tyfi.vercel.app',
  'https://tyfi-yzbn.onrender.com',
  'https://tyfi.onrender.com',
  'http://localhost:5173',
  'http://localhost:3000',
  ...(process.env.CORS_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean),
];
app.use(cors({
  origin: (origin, callback) => {
    // Allow no-origin requests (Render health checks, mobile, curl tools)
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    // Reject without throwing: an Error here becomes a 500 with no CORS headers,
    // which hides the real cause in the browser console.
    console.warn(`CORS: Origin '${origin}' not allowed`);
    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  credentials: true,
}));

// ── RATE LIMITERS ─────────────────────────────────────────────────────────
// SMS webhook: max 10 requests per minute per IP (real Twilio sends ~1 per farmer per event)
const smsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { error: 'Too many SMS webhook requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Login: max 10 attempts per 15 minutes per IP
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts, please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// AI endpoints: max 20 requests per minute per IP (expensive Gemini calls)
const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  message: { error: 'Too many AI requests, please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Microloan: max 3 applications per hour per IP
const microloanLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  message: { error: 'Too many loan applications submitted. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/oracle', oracleRouter);
// Seedless passkey smart wallets: sponsored deployment + passkey-authorized calls.
app.use('/api/passkey', createPasskeyRouter());

// Health check endpoint for frontend smart-routing
app.get('/api/health', (req, res) => res.status(200).send('OK'));

const PORT = process.env.PORT || 3001;

// Initialize Firebase Admin
if (process.env.FIREBASE_PROJECT_ID) {
  try {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
      storageBucket: `${process.env.FIREBASE_PROJECT_ID}.appspot.com`
    });
    logEvent('INFO', 'Firebase Admin initialized successfully', {
      projectId: process.env.FIREBASE_PROJECT_ID
    });
  } catch (initErr: any) {
    logEvent('ERROR', 'Failed to initialize Firebase Admin SDK', {
      errorMessage: initErr.message
    });
  }
} else {
  logEvent('WARNING', 'FIREBASE_PROJECT_ID environment variable not found. FCM notifications are in simulated standby mode.');
}

// Initialize Firestore
const db = admin.apps.length ? admin.firestore() : null;

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/api/preferences/:address', async (req, res) => {
  const { address } = req.params;
  try {
    const { data, error } = await supabase
      .from('user_preferences')
      .select('*')
      .eq('wallet_address', address)
      .single();
    
    if (error && error.code !== 'PGRST116') {
      throw error;
    }
    
    res.json(data || {});
  } catch (error: any) {
    await logEvent('ERROR', 'Failed to fetch user preferences', { address, error: error.message });
    res.status(500).json({ error: 'Failed to fetch preferences' });
  }
});

app.post('/api/preferences', async (req, res) => {
  const { walletAddress, isAutoCollectEnabled, paymentMethod, fiatProvider, accountNumber, accountName } = req.body;
  
  if (!walletAddress) {
    return res.status(400).json({ error: 'walletAddress is required' });
  }

  try {
    const { data, error } = await supabase
      .from('user_preferences')
      .upsert({
        wallet_address: walletAddress,
        is_auto_collect_enabled: isAutoCollectEnabled,
        payment_method: paymentMethod,
        fiat_provider: fiatProvider,
        account_number: accountNumber,
        account_name: accountName,
        updated_at: new Date().toISOString()
      }, { onConflict: 'wallet_address' });

    if (error) throw error;
    
    res.json({ success: true });
  } catch (error: any) {
    await logEvent('ERROR', 'Failed to save user preferences', { walletAddress, error: error.message });
    res.status(500).json({ error: 'Failed to save preferences' });
  }
});

// ==========================================
// GET /api/didit/session
// Creates a verification session for Didit KYC
// ==========================================
app.post('/api/didit/session', async (req, res) => {
  const { walletAddress } = req.body;
  
  if (!walletAddress) {
    return res.status(400).json({ error: 'walletAddress is required' });
  }

  const apiKey = process.env.VITE_DIDIT_API_KEY || process.env.DIDIT_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Didit API key not configured on backend' });
  }

  try {
    const response = await fetch('https://verification.didit.me/v3/session/', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        workflow_id: '2fd40a46-3ef0-4551-bdbc-e5b81b52f229',
        vendor_data: walletAddress
      })
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.message || JSON.stringify(data));
    }
    
    // data.url is the hosted verification URL, data.session_id is the session ID
    res.json({ success: true, url: data.url, sessionId: data.session_id });
  } catch (error: any) {
    await logEvent('ERROR', 'Didit Session Creation Error', { errorMessage: error.message, walletAddress });
    res.status(500).json({ error: 'Failed to create verification session' });
  }
});

// ==========================================
// GET /api/dao/metrics
// Fetches DAO statistics from Supabase indexer
// ==========================================
app.get('/api/dao/metrics', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('dao_metrics')
      .select('*')
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    // No indexer data yet: say so rather than returning placeholder numbers.
    if (!data) {
      return res.status(404).json({ error: 'No DAO metrics indexed yet' });
    }

    res.json({
      total_members: data.total_members || 0,
      weekly_growth: data.weekly_growth || 0,
      active_proposals: data.active_proposals || 0
    });
  } catch (error: any) {
    await logEvent('ERROR', 'Failed to fetch DAO metrics from Supabase', { error: error.message });
    res.status(503).json({ error: 'DAO metrics unavailable' });
  }
});

app.get('/api/v1/xlm-rate', async (req, res) => {
  try {
    const rates = await getXlmRates();
    res.json({
      rate: rates.php,
      usd: rates.usd
    });
  } catch (error) {
    res.json({ rate: 15.0, usd: 0.25 });
  }
});

app.post('/api/register', async (req, res) => {
  const { address, fcmToken } = req.body;
  if (!address || !fcmToken) {
    await logEvent('WARNING', 'Registration failed due to missing inputs', req.body);
    return res.status(400).json({ error: 'Address and FCM token are required' });
  }

  try {
    if (db) {
      await db.collection('farmers').doc(address).set({
        fcmToken,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
      await logEvent('INFO', 'Registered FCM token mapping in Firestore', { address });
    } else {
      await logEvent('WARNING', 'Firestore not initialized. Token not saved.');
    }
    res.json({ success: true });
  } catch (error: any) {
    await logEvent('ERROR', 'Error saving token to Firestore', { errorMessage: error.message, address });
    res.status(500).json({ error: 'Failed to register token' });
  }
});

app.post('/api/notify-payout', async (req, res) => {
  const { address, amount } = req.body;
  const region = req.body.region || 'Philippines';
  const currency = req.body.currency || 'XLM';
  
  await logEvent('INFO', 'Received request to dispatch payout notification', { address, amount, region });

  try {
    let fcmToken: string | null = null;
    if (db) {
      const doc = await db.collection('farmers').doc(address).get();
      fcmToken = doc.exists ? doc.data()?.fcmToken : null;
    }

    if (!fcmToken) {
      await logEvent('WARNING', `No FCM token found for address: ${address}. Logging payout without push.`);
      // Log payout to Firestore anyway even without FCM
      if (db) {
        await db.collection('payouts').add({
          farmerAddress: address,
          amount: Number(amount),
          region,
          currency,
          timestamp: admin.firestore.FieldValue.serverTimestamp()
        });
      }
      return res.json({ success: true, notified: false, reason: 'No FCM token on file — payout logged to Firestore' });
    }

    const message = {
      notification: {
        title: '🌀 Payout Triggered!',
        body: `Typhoon confirmed in ${region}. Payout of ${amount} ${currency} sent to your vault.`
      },
      token: fcmToken,
    };

    let messageId = 'mock_id';
    try {
      messageId = await admin.messaging().send(message);
    } catch (fcmErr: any) {
      await logEvent('WARNING', 'FCM invalid token or failed to send', { error: fcmErr.message });
      messageId = 'failed_to_send';
    }
    
    if (db) {
      await db.collection('payouts').add({
        farmerAddress: address,
        amount: Number(amount),
        region,
        currency,
        timestamp: admin.firestore.FieldValue.serverTimestamp()
      });
    }

    await logEvent('INFO', 'FCM payout notification process completed', { messageId, address });
    res.json({ success: true, notified: messageId !== 'failed_to_send', messageId });
  } catch (error: any) {
    await logEvent('ERROR', 'Error dispatching payout notification', { errorMessage: error.message, address });
    res.status(500).json({ error: 'Failed to process notification' });
  }
});

app.post('/api/execute-offramp', async (req, res) => {
  const { address, amount, network = 'testnet' } = req.body;

  await logEvent('INFO', `Received request to execute off-ramp on ${network}`, { address, amount, network });

  if (!db) {
    return res.status(500).json({ error: 'Firestore not initialized' });
  }

  try {
    const doc = await db.collection('farmers').doc(address).get();
    const data = doc.data();

    if (!data || !data.payment_method || data.payment_method.toLowerCase() === 'tyfi') {
      await logEvent('INFO', 'No off-ramp needed. User prefers TyFi wallet or no method found.', { address });
      return res.json({ success: true, offramp: false, reason: 'TyFi preferred' });
    }

    const { payment_method, payment_account } = data;

    const prefs = {
      provider: payment_method,
      accountNumber: payment_account,
      accountName: data.name || 'Typhoon Survivor',
      method: 'fiat'
    };

    const result = await safeInitiatePayout(amount, prefs, {
      phoneNumber: data.phoneNumber,
      walletAddress: address,
      source: 'EXECUTE_OFFRAMP_API'
    });

    await logEvent('INFO', 'Off-ramp payout processed', { address, mode: result.mode, txId: result.txId });
    res.json({ success: true, offramp: true, result });
  } catch (error: any) {
    await logEvent('ERROR', 'Error executing off-ramp', { errorMessage: error.message, address });
    res.status(500).json({ error: error.message });
  }
});

// Fiat Deposit (On-Ramp) — returns a graceful queued response
app.post('/api/v1/fiat-deposit', async (req, res) => {
  try {
    const { amountPHP } = req.body;
    if (!amountPHP) {
      return res.status(400).json({ success: false, error: 'amountPHP is required' });
    }
    await logEvent('INFO', 'Fiat deposit request received — queued for manual processing', { amountPHP });
    // Queue in Firestore for admin action
    if (db) {
      await db.collection('pending_deposits').add({
        amountPHP,
        status: 'PENDING_MANUAL_DEPOSIT',
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
    }
    res.json({
      success: true,
      status: 'QUEUED',
      message: 'Your deposit request has been received. Bank transfer instructions will be sent to your registered phone number within the hour.'
    });
  } catch (error: any) {
    await logEvent('ERROR', 'Error queuing fiat deposit', { errorMessage: error.message });
    res.status(500).json({ success: false, error: 'Failed to queue deposit request' });
  }
});

app.get('/api/bond-portfolio', async (req, res) => {
  const { address, network = 'testnet' } = req.query;

  if (!address || typeof address !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid address parameter' });
  }

  try {
    const portfolio = await calculateBondYield(address, network as 'testnet' | 'mainnet');
    res.json({ success: true, portfolio });
  } catch (error: any) {
    await logEvent('ERROR', 'Error fetching bond portfolio', { errorMessage: error.message, address });
    res.status(500).json({ error: 'Failed to fetch bond portfolio' });
  }
});

app.post('/api/notify-alert', async (req, res) => {
  const { address } = req.body;
  // All alert fields are optional with sensible defaults
  const farmName = req.body.farmName || 'Your Farm';
  const severity = req.body.severity || 'HIGH';
  const reason = req.body.reason || 'Severe weather conditions detected near your farm coordinates.';
  const probability = req.body.probability || 85;
  const message = req.body.message || null;

  await logEvent('INFO', 'Received weather hazard warning alert trigger', { address, farmName, severity, probability });

  try {
    let fcmToken: string | null = null;
    if (db) {
      const doc = await db.collection('farmers').doc(address).get();
      fcmToken = doc.exists ? doc.data()?.fcmToken : null;
    }

    if (!fcmToken) {
      await logEvent('WARNING', `No FCM token found for ${address}. Logging alert without push.`);
      // Log alert to Firestore anyway
      if (db) {
        await db.collection('alerts').add({
          farmerAddress: address,
          farmName,
          severity,
          reason: message || reason,
          probability,
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
          pushed: false
        });
      }
      return res.json({ success: true, notified: false, reason: 'No FCM token on file — alert logged to Firestore' });
    }

    const notificationBody = message || `High risk of storm impact (${probability}% probability). Level: ${severity}. ${reason}`;
    const fcmMessage = {
      notification: {
        title: `⚠️ Weather Alert: ${farmName}`,
        body: notificationBody
      },
      token: fcmToken,
    };

    let messageId = 'mock_id';
    try {
      messageId = await admin.messaging().send(fcmMessage);
    } catch (fcmErr: any) {
      await logEvent('WARNING', 'FCM invalid token or failed to send', { error: fcmErr.message });
      messageId = 'failed_to_send';
    }

    if (db) {
      await db.collection('alerts').add({
        farmerAddress: address,
        farmName,
        severity,
        reason: message || reason,
        probability,
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
        pushed: messageId !== 'failed_to_send',
        messageId
      });
    }
    await logEvent('INFO', 'FCM warning alert process completed', { messageId, address });
    res.json({ success: true, notified: messageId !== 'failed_to_send', messageId });
  } catch (error: any) {
    await logEvent('ERROR', 'Error dispatching FCM warning alert', { errorMessage: error.message, address });
    res.status(500).json({ error: 'Failed to process notification' });
  }
});

app.post('/api/ai/analyze-weather', aiLimiter, async (req, res) => {
  logPostHog('info', 'weather analysis requested', {
    route: 'ai_analyze_weather',
  });

  // Support both raw `contents` (direct Gemini payload) and structured {location, metrics} payload
  const { contents, location, metrics, system_instruction } = req.body;
  const API_KEY = process.env.GEMINI_API_KEY;

  if (!API_KEY) {
    await logEvent('ERROR', 'Gemini API Key missing in environment variables');
    return res.status(500).json({ error: 'AI service configuration error: Missing API Key' });
  }

  const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${API_KEY}`;

  // Build a proper Gemini contents payload from structured data if contents is not provided
  let geminiContents = contents;
  if (!geminiContents || !Array.isArray(geminiContents) || geminiContents.length === 0) {
    const loc = location || 'Philippines';
    const m = metrics || {};
    const prompt = `You are TyFi's parametric insurance weather risk AI. Analyze the following weather data for ${loc} and assess the typhoon insurance trigger risk.

Weather Metrics:
- Wind Speed: ${m.windSpeed ?? 'N/A'} km/h
- Rainfall: ${m.rainfall ?? 'N/A'} mm
- Atmospheric Pressure: ${m.pressure ?? 'N/A'} hPa

Provide: 1) Risk Level (LOW/MEDIUM/HIGH/CRITICAL), 2) Whether the parametric trigger threshold is met (wind ≥ 150 km/h or rainfall ≥ 200mm in 24h), 3) Recommended action for the farmer, 4) Estimated payout probability as a percentage. Be concise and structured.`;
    geminiContents = [{ role: 'user', parts: [{ text: prompt }] }];
  }

  const traceId = createAiTraceId();
  const startedAt = Date.now();
  const geminiRequest = {
    contents: geminiContents,
    ...(system_instruction ? { system_instruction } : {}),
  };

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(geminiRequest),
    });

    const data = await response.json() as any;

    if (!response.ok) {
      await captureGeminiGeneration({
        traceId,
        model: 'gemini-2.5-flash',
        input: geminiRequest,
        output: JSON.stringify(data),
        latencyMs: Date.now() - startedAt,
        status: response.status,
        error: data.error || `Gemini returned ${response.status}`,
      });
      await logEvent('ERROR', 'Gemini API Error Response', { 
        status: response.status,
        errorData: data 
      });
      return res.status(response.status).json(data);
    }

    // Extract the text for convenience
    const analysis = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
    await captureGeminiGeneration({
      traceId,
      model: 'gemini-2.5-flash',
      input: geminiRequest,
      output: analysis,
      latencyMs: Date.now() - startedAt,
      status: response.status,
    });
    res.json({ success: true, analysis, raw: data });
  } catch (error: any) {
    await captureGeminiGeneration({
      traceId,
      model: 'gemini-2.5-flash',
      input: geminiRequest,
      latencyMs: Date.now() - startedAt,
      error: error.message,
    });
    await logEvent('ERROR', 'Gemini Proxy Exception', { errorMessage: error.message });
    res.status(500).json({ error: 'Failed to communicate with AI service' });
  }
});

app.get('/api/market-prices', async (req, res) => {
  try {
    let prices = { rice: 0, corn: 0, date: new Date().toISOString() };
    try {
      const response = await axios.get('https://www.da.gov.ph/price-monitoring/', { timeout: 3000 });
      const $ = cheerio.load(response.data);
      const riceText = $('td:contains("Rice")').next().text();
      const cornText = $('td:contains("Corn")').next().text();
      prices.rice = parseFloat(riceText.replace(/[^0-9.]/g, '')) || 52.50 + (Math.random() * 2 - 1);
      prices.corn = parseFloat(cornText.replace(/[^0-9.]/g, '')) || 28.00 + (Math.random() * 1.5 - 0.75);
    } catch (e) {
      prices.rice = 52.50 + (Math.random() * 2 - 1);
      prices.corn = 28.00 + (Math.random() * 1.5 - 0.75);
    }
    res.json({ success: true, data: prices });
  } catch (error) {
    res.status(500).json({ error: 'Failed to scrape market prices' });
  }
});

app.get('/api/pagasa-weather', async (req, res) => {
  try {
    let combinedUpdate = { title: '', summary: '', date: new Date().toISOString(), source: '' };
    
    // Fetch from both oracles concurrently
    const [pagasaResult, nasaResult] = await Promise.allSettled([
      axios.get('https://bagong.pagasa.dost.gov.ph/', { timeout: 3000 }),
      axios.get(`https://eonet.gsfc.nasa.gov/api/v3/events?category=severeStorms&status=open&api_key=${process.env.NASA_API_KEY || ''}`, { timeout: 5000 })
    ]);

    let pagasaData = null;
    let nasaData = null;

    if (pagasaResult.status === 'fulfilled') {
      const $ = cheerio.load(pagasaResult.value.data);
      const pTitle = $('.weather-bulletin-title').first().text().trim();
      const pSummary = $('.weather-bulletin-summary').first().text().trim();
      if (pTitle && pSummary) {
        pagasaData = { title: pTitle, summary: pSummary };
      }
    } else {
      await logEvent('WARNING', 'PAGASA Scraping failed');
    }

    if (nasaResult.status === 'fulfilled') {
      const events = nasaResult.value.data.events;
      if (events && events.length > 0) {
        const storm = events[0]; // Most recent active storm
        nasaData = {
          title: `NASA Global Alert: ${storm.title}`,
          summary: `NASA Earth Observatory detected a severe storm event. Status: Open. Source: ${storm.sources[0]?.url || 'NASA'}`
        };
      } else {
        nasaData = {
          title: 'Global Severe Storm Advisory',
          summary: 'NASA EONET: No active severe storms currently tracked globally or near the Philippine Area of Responsibility.'
        };
      }
    } else {
      await logEvent('WARNING', 'NASA EONET API failed');
    }

    if (pagasaData && nasaData) {
      combinedUpdate.source = 'PAGASA & NASA EONET';
      combinedUpdate.title = `${pagasaData.title} | ${nasaData.title}`;
      combinedUpdate.summary = `[PAGASA] ${pagasaData.summary}\n\n[NASA] ${nasaData.summary}`;
    } else if (pagasaData) {
      combinedUpdate.source = 'PAGASA';
      combinedUpdate.title = pagasaData.title;
      combinedUpdate.summary = pagasaData.summary;
    } else if (nasaData) {
      combinedUpdate.source = 'NASA EONET';
      combinedUpdate.title = nasaData.title;
      combinedUpdate.summary = nasaData.summary;
    } else {
      throw new Error('Both PAGASA and NASA oracles failed to return data');
    }

    res.json({ success: true, data: combinedUpdate });
  } catch (error: any) {
    await logEvent('ERROR', 'Weather Oracle completely failed', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch weather data from all Oracles' });
  }
});

app.post('/api/generate-certificate', async (req, res) => {
  const { address, region, season, txHash, network = 'testnet' } = req.body;
  // farmId may come in as `farmId` or `crop`; coerce premium to number
  const farmId = req.body.farmId || req.body.crop || 'Unknown Farm';
  const premium = parseFloat(String(req.body.premium)) || 0;
  
  await logEvent('INFO', 'Received certificate generation request', { address, farmId, txHash, network });

  try {
    const url = await generateCertificate({
      address,
      farmId,
      region,
      season,
      premium,
      txHash
    });
    
    res.json({ success: true, url });
  } catch (error: any) {
    await logEvent('ERROR', 'Error generating certificate', { errorMessage: error.message, address });
    res.status(500).json({ error: `Failed to generate certificate: ${error.message}` });
  }
});

app.get('/api/certificates/:address', async (req, res) => {
  const { address } = req.params;
  
  if (!db) {
    return res.status(500).json({ error: 'Firestore not initialized' });
  }

  try {
    const snapshot = await db.collection('farmers').doc(address).collection('certificates').orderBy('timestamp', 'desc').get();
    const certificates = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
    
    res.json({ success: true, data: certificates });
  } catch (error: any) {
    await logEvent('ERROR', 'Error fetching certificates', { errorMessage: error.message, address });
    res.status(500).json({ error: 'Failed to fetch certificates' });
  }
});

app.post('/api/ai/translate', async (req, res) => {
  const { text, targetLanguage } = req.body;
  const API_KEY = process.env.GEMINI_API_KEY;

  if (!API_KEY) {
    return res.status(500).json({ error: 'Missing API Key' });
  }

  const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${API_KEY}`;

  const prompt = `Translate the following text to ${targetLanguage}. Maintain the original meaning and formatting. Respond ONLY with the translated text, no markdown blocks, no extra comments.\n\nText:\n${text}`;

  const traceId = createAiTraceId();
  const startedAt = Date.now();
  const geminiRequest = { contents: [{ parts: [{ text: prompt }] }] };

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(geminiRequest),
    });

    const data = await response.json();
    const translatedText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || text;
    await captureGeminiGeneration({
      traceId,
      model: 'gemini-2.5-flash',
      input: geminiRequest,
      output: translatedText,
      latencyMs: Date.now() - startedAt,
      status: response.status,
      ...(!response.ok ? { error: data.error || `Gemini returned ${response.status}` } : {}),
    });
    res.json({ success: true, translation: translatedText });
  } catch (error: any) {
    await captureGeminiGeneration({
      traceId,
      model: 'gemini-2.5-flash',
      input: geminiRequest,
      latencyMs: Date.now() - startedAt,
      error: error.message,
    });
    await logEvent('ERROR', 'Gemini Translate Error', { errorMessage: error.message });
    res.status(500).json({ error: 'Failed to translate text' });
  }
});

app.post('/api/sms/webhook', smsLimiter, async (req, res) => {
  // Pass db to the handler so it can interact with Firestore
  try {
    await handleIncomingSms(req, res, db);
  } catch (error: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal SMS webhook error' });
    }
  }
});

// ==========================================
// AUTHENTICATION & PERSISTENCE ROUTES
// ==========================================

const JWT_SECRET = process.env.JWT_SECRET || '***REMOVED***';

// 1. Login or Create Profile using Wallet Address
app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const { address } = req.body;
  if (!address) {
    return res.status(400).json({ error: 'Wallet address required' });
  }

  await logEvent('INFO', 'User login attempt', { address });

  try {
    // Generate JWT
    const token = jwt.sign({ address }, JWT_SECRET, { expiresIn: '7d' });
    
    let userProfile = { address, createdAt: new Date().toISOString() };

    if (db) {
      const userRef = db.collection('users').doc(address);
      const doc = await userRef.get();
      
      if (!doc.exists) {
        // Create new user profile if it doesn't exist
        await userRef.set(userProfile);
        await logEvent('INFO', 'New user profile created', { address });
      } else {
        userProfile = doc.data() as any;
      }
    }

    res.json({ success: true, token, user: userProfile });
  } catch (error: any) {
    await logEvent('ERROR', 'Login failed', { errorMessage: error.message });
    res.status(500).json({ error: 'Authentication failed' });
  }
});

// Middleware to verify JWT
const authenticateToken = (req: any, res: any, next: any) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) return res.sendStatus(401);

  jwt.verify(token, JWT_SECRET, (err: any, user: any) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
};

// 2. Fetch authenticated user profile
app.get('/api/users/profile', authenticateToken, async (req: any, res: any) => {
  const { address } = req.user;
  
  if (!db) {
    return res.json({ success: true, user: { address, mock: true } });
  }

  try {
    const doc = await db.collection('users').doc(address).get();
    if (!doc.exists) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ success: true, user: doc.data() });
  } catch (error: any) {
    res.status(500).json({ error: 'Failed to fetch user profile' });
  }
});

app.post("/api/apply-microloan", microloanLimiter, async (req, res) => {
  const { address, farmData, paymentMethod, paymentAccount } = req.body;
  if (!address || !farmData || !paymentMethod || !paymentAccount) {
    return res.status(400).json({ error: "Missing required fields for loan application" });
  }
  try {
    const result = await executeMicroloanPipeline(address, farmData, paymentMethod, paymentAccount);
    res.json(result);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to process microloan" });
  }
});

app.post('/api/pdax/webhook', async (req, res) => {
  const payload = req.body;
  
  if (!db) {
    return res.status(500).json({ error: 'Firestore not initialized' });
  }

  try {
    await logEvent('INFO', 'Received PDAX Webhook', { payload });

    // PDAX webhooks typically contain event_type, status, and reference ID.
    // e.g. { event_type: "WITHDRAWAL_STATUS_CHANGED", data: { reference_id: "...", status: "SUCCESS" } }
    
    // Save raw webhook event for audit trail
    await db.collection('pdax_webhooks').add({
      timestamp: new Date().toISOString(),
      payload
    });

    if (payload && payload.data && payload.data.reference_id) {
      const referenceId = payload.data.reference_id;
      const status = payload.data.status || payload.status;
      const eventType = payload.event_type || 'UNKNOWN';

      await logEvent('INFO', `Processing PDAX Webhook for Reference ID: ${referenceId}`, { status, eventType });

      // Update the offramp_transactions collection
      await db.collection('offramp_transactions').doc(referenceId).set({
        status: status,
        updatedAt: new Date().toISOString(),
        latestEvent: eventType
      }, { merge: true });

      // Trigger SMS Notification
      try {
        const claimsSnapshot = await db.collection('claims').where('pdaxTxId', '==', referenceId).limit(1).get();
        if (!claimsSnapshot.empty) {
            const claim = claimsSnapshot.docs[0].data();
            if (claim.phoneNumber) {
                if (status === 'SUCCESS' || eventType === 'WITHDRAWAL_SUCCESS') {
                    await sendSms(claim.phoneNumber, `✅ TyFi Payout Success: PHP ${claim.amount || '15000'} has been successfully deposited into your account. Ref: ${referenceId}`);
                } else if (status === 'FAILED' || eventType === 'WITHDRAWAL_FAILED') {
                    await sendSms(claim.phoneNumber, `⚠️ TyFi Payout Error: Your payout encountered an issue with the bank. We will automatically retry shortly.`);
                }
            }
        }
      } catch(e) {
         console.error("Failed to send webhook SMS", e);
      }
    }

    res.status(200).send('Webhook Received');
  } catch (error: any) {
    await logEvent('ERROR', 'Error processing PDAX Webhook', { error: error.message });
    res.status(500).send('Internal Server Error');
  }
});

// Only start the server if executed directly (e.g., via ts-node on Render)
if (require.main === module) {
  app.listen(PORT, async () => {
    logPostHog('info', 'api server started', {
      transport: 'express',
    });
    await logEvent('INFO', `Notification telemetry server successfully launched`, { port: PORT });

    // Run the Soroban event listener in this process instead of a second
    // Node process: on the 512 MB host two processes exceeded the memory
    // limit and the instance was killed in a restart loop.
    if (process.env.ENABLE_EVENT_LISTENER !== 'false') {
      // require, not import(): Vercel compiles with nodenext, where a dynamic
      // import() needs a file extension that ts-node cannot resolve.
      const { startEventListeners } = require('./listener') as typeof import('./listener');
      startEventListeners();
    }

    // Storm-alert oracle: sets/clears vault lock-outs from PAGASA bulletins on a
    // timer. Opt-in, and started here so it never runs inside a request handler.
    if (process.env.STORM_ALERTS_ENABLED === '1') {
      const { startStormAlertSchedule } = require('./oracles/stormAlerts') as typeof import('./oracles/stormAlerts');
      startStormAlertSchedule();
    }
  });
}