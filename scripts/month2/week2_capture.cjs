// Screenshots of the app reading the live testnet vault, for week 2.
// READ-ONLY: the demo farmer is viewed by public address, no key is ever given
// to the browser, and every request that could send something is blocked.
//
// What is mocked, and why: the app learns a storm's name and damage from public
// weather feeds, and no real storm has our typhoon id, so the weather is replaced
// with one that mirrors the oracle report (same id, same damage). The "paid" state lives only in the claimant's own browser, so it is
// seeded. Each image says so in a caption, and its file name starts with
// "mocked-". The policy, hold, countdown, cancel and claim check are the vault's.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');
const puppeteer = require(path.join(root, 'oracle-scraper', 'node_modules', 'puppeteer-core'));
const SDK = require('@stellar/stellar-sdk');

const APP_URL = process.env.APP_URL || 'http://localhost:5199/';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = process.env.SHOT_DIR || path.join(root, 'month2', 'screenshots', 'week2');
const RPC_HOST = 'soroban-testnet.stellar.org';
const VIEWPORTS = [['desktop', 1280, 900], ['phone390', 390, 844]];
const READ_METHODS = new Set(['simulateTransaction', 'getLedgerEntries', 'getLatestLedger', 'getNetwork', 'getHealth', 'getEvents', 'getTransaction', 'getFeeStats']);

/** Text that must be on screen, per state. */
const EXPECT = {
  held: () => /^\d+m \d\ds$/m.test(document.querySelector('[data-testid=payout-held]')?.innerText ?? ''),
  open: () => [...document.querySelectorAll('button')].some((b) => /^Claim .*Payout\)/.test(b.innerText.trim()) && !b.disabled),
  cancelled: () => /cancelled by the co-op guardians/.test(document.querySelector('[data-testid=payout-cancelled]')?.innerText ?? ''),
  blocked: () => /not covered/.test(document.querySelector('[data-testid=claim-blocked]')?.innerText ?? ''),
  paid: () => /Claim processed/.test(document.body.innerText),
};

class Capture {
  static async start() {
    const c = new Capture();
    c.vaults = new Set();
    c.functions = new Set();
    c.blocked = new Set();
    c.browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
    return c;
  }

  stop() { return this.browser.close(); }

  /** One state in both sizes, taken together. Resolves to the files written. */
  shot(name, options) {
    return Promise.all(VIEWPORTS.map((v) => this.#one(name, v, options)));
  }

  async #one(name, [label, width, height], { state, farmer, farmId, typhoonId, damage, paidXlm, timeout = 60_000 }) {
    const context = await this.browser.createBrowserContext();
    try {
      const page = await context.newPage();
      const run = this.#capture(page, { name, label, width, height, state, farmer, farmId, typhoonId, damage, paidXlm, timeout });
      let timer;
      const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${name} ${label}: no "${state}" screen within ${timeout / 1000} s`)), timeout); });
      try { return await Promise.race([run, limit]); } finally { clearTimeout(timer); run.catch(() => {}); }
    } finally {
      await context.close();
    }
  }

  async #capture(page, o) {
    await page.setViewport({ width: o.width, height: o.height, isMobile: o.width < 500, deviceScaleFactor: o.width < 500 ? 2 : 1 });
    await page.evaluateOnNewDocument((farmer, farmId, paidXlm, typhoonId, damage) => {
      const set = (k, v) => localStorage.setItem(`typhoon_vault_${k}`, v);
      const farm = {
        id: farmId, farmName: farmId.replace(/_/g, ' '), cropType: 'Rice', region: 'Eastern Visayas', farmSize: 1, totalCropValue: 250, isInsured: true,
        latitude: 11.24, longitude: 125, initialInvestment: 100, expectedHarvestValue: 250, plantingDate: '2026-12-01',
        ...(paidXlm ? { hasClaimed: true, claimedAmount: paidXlm } : {}),
      };
      set('network', 'testnet'); set('isWalletConnected', 'true'); set('walletAddress', farmer);
      set(`legal_consent_testnet_${farmer}`, 'true'); set(`role_testnet_${farmer}`, 'farmer'); set('activeTab', 'zk');
      set(`testnet_${farmer}`, JSON.stringify({
        farms: [farm], isVerified: true, hasAgreedToLegal: true, claims: [],
        profileForm: { farmerName: 'Demo Farmer', region: 'Eastern Visayas', rsbsaNumber: 'demo', phoneNumber: 'demo', uploadedRsbsa: 'verified', uploadedValidId: 'verified', isSeekingAssistance: false },
      }));
      // The app falls back to this cached weather because #route fails the feeds.
      localStorage.setItem('typhoon_vault_weather_cache', JSON.stringify({
        temperature: 25, windSpeed: 160, windGusts: 160, rainfall: 80, rain: 80, condition: 'Stormy', weatherCode: 95, humidity: 95, pressure: 970,
        timestamp: new Date().toLocaleTimeString(), updatedAt: new Date().toISOString(), damageEstimation: damage, cropHealthIndex: 0.3, agromonitorStatus: 'Mocked',
        hourlyTime: [], hourlyWindSpeed: [], hourlyPrecipitation: [], activeStorm: { name: typhoonId, lat: 11.1, lon: 125.4, severity: 'Mocked' },
      }));
    }, o.farmer, o.farmId, o.paidXlm ?? 0, o.typhoonId, o.damage);
    await page.setRequestInterception(true);
    page.on('request', (req) => this.#route(req));
    await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: o.timeout });
    await page.waitForFunction(EXPECT[o.state], { timeout: o.timeout, polling: 200 });
    const note = o.paidXlm
      ? 'MOCKED: this paid state is seeded browser data (amount from the on-chain claim). The storm feed is mocked too.'
      : 'Live testnet vault: policy, hold and claim status. MOCKED: storm name and damage feed.';
    await page.evaluate((text) => {
      const el = document.querySelector('[data-testid=payout-held],[data-testid=payout-cancelled],[data-testid=claim-blocked]')
        ?? [...document.querySelectorAll('button,span')].find((x) => /^Claim (\d|processed)/.test(x.innerText.trim()));
      el?.scrollIntoView({ block: 'center' });
      const bar = document.createElement('div');
      bar.textContent = text;
      bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#fde047;color:#111;font:600 12px/1.4 system-ui;padding:6px 10px;text-align:center';
      document.body.appendChild(bar);
    }, note);
    await new Promise((r) => setTimeout(r, 400));
    const file = path.join(OUT, `mocked-${o.paidXlm ? 'paid' : 'weather'}-${o.name}-${o.label}.png`);
    fs.mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: file });
    return file;
  }

  #route(req) {
    const url = new URL(req.url());
    const block = () => { this.blocked.add(`${req.method()} ${url.hostname}`); return req.abort(); };
    const read = req.method() === 'GET' || req.method() === 'HEAD' || req.method() === 'OPTIONS';

    if (/posthog|firestore|identitytoolkit|googleapis\.com$/.test(url.hostname) && !/^fonts\./.test(url.hostname)) return block();
    if (/(^|\.)(open-meteo\.com|openweathermap\.org|gdacs\.org)$/.test(url.hostname) || url.pathname.endsWith('/oracle/api/v1/latest')) return req.respond({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '' });
    if (url.hostname === RPC_HOST && req.method() === 'POST') {
      let call;
      try { call = JSON.parse(req.postData()); } catch { return block(); }
      if (!READ_METHODS.has(call.method)) return block();
      if (call.method === 'simulateTransaction') {
        try {
          const invoke = SDK.TransactionBuilder.fromXDR(call.params.transaction, SDK.Networks.TESTNET).operations[0].func.invokeContract();
          this.vaults.add(SDK.Address.fromScAddress(invoke.contractAddress()).toString());
          this.functions.add(invoke.functionName().toString());
        } catch { /* not a contract call */ }
      }
      return req.continue();
    }
    return read ? req.continue() : block();
  }
}

module.exports = { Capture };
