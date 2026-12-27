// Month 2: checks the voting screens against the new DAO in a real browser,
// with two small test wallets, before the vault is linked to it. TESTNET ONLY.
//
//   node scripts/month2/vote_screens.mjs empty     read-only: page without proposals, proposal form
//   node scripts/month2/vote_screens.mjs prepare   SENDS 3: two 100 XLM deposits, one test proposal
//   node scripts/month2/vote_screens.mjs vote      SENDS 2: both wallets vote through the page
//   node scripts/month2/vote_screens.mjs preview   read-only: card and lock warning again, as freighter_wallet
//   node scripts/month2/vote_screens.mjs vault-page  read-only: the Vault page, as freighter_wallet
//   node scripts/month2/vote_screens.mjs unlock    SENDS 2: "Get my shares back", after voting ends
//   node scripts/month2/vote_screens.mjs finish    SENDS 2: withdraws exactly the shares of the two deposits
//
// Needs the app at APP_URL (default http://localhost:5199/). What is not real:
// the Freighter popup. The page talks to it by window messages, and a stand-in
// answers them. Keys stay in this process, which signs only the one expected
// call per wallet and stage. Every other request that could send is blocked.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Address, Keypair, Networks, TransactionBuilder, rpc, scValToNative } from '@stellar/stellar-sdk';
import { DAO, ID, NET, TxLog, VAULT, addressOf, root, secretOf, sourceArgs, view } from './lib.mjs';

const puppeteer = createRequire(import.meta.url)(path.join(root, 'oracle-scraper', 'node_modules', 'puppeteer-core'));
const APP_URL = process.env.APP_URL || 'http://localhost:5199/';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = process.env.SHOT_DIR || path.join(root, 'month2', 'screenshots', 'week2-dao');
const DEPOSIT = 1_000_000_000n; // 100 XLM
const VOTING_LEDGERS = 180; //     ~15 minutes
const WALLETS = [
  { id: 'user_2', label: 'desktop1280', width: 1280, height: 900, vote: 'For' },
  { id: 'user_3', label: 'phone390', width: 390, height: 844, vote: 'Against' },
];
const READ_METHODS = new Set(['simulateTransaction', 'getLedgerEntries', 'getLatestLedger', 'getNetwork', 'getHealth', 'getEvents', 'getTransaction', 'getFeeStats']);

const server = new rpc.Server('https://soroban-testnet.stellar.org');
const log = new TxLog(path.join(root, 'contracts', 'deployments', 'month2-dao-testnet.json'), {});
const stop = (why) => { throw new Error(`STOP: ${why}`); };
const num = (s) => BigInt(s.replace(/"/g, ''));
const walletShares = (a) => num(view(VAULT, 'get_lp_shares', ['--lp', a]));
const locked = (a) => JSON.parse(view(DAO, 'get_locked_shares', ['--voter', a]) || 'null');
const say = (...a) => console.log(...a);

async function record(step, hash, details) {
  let tx = await server.getTransaction(hash);
  for (let i = 0; i < 30 && tx.status === 'NOT_FOUND'; i++) {
    await new Promise((r) => setTimeout(r, 1_000));
    tx = await server.getTransaction(hash);
  }
  delete log.data.sending;
  if (tx.status !== 'SUCCESS') stop(`${step} ${hash} is ${tx.status}`);
  log.record(step, { hash, ledger: tx.ledger, closedAt: new Date(Number(tx.createdAt) * 1000).toISOString(), ...details });
  return tx.returnValue ? scValToNative(tx.returnValue) : null;
}
function sending(step) {
  if (log.data.sending) stop(`${log.data.sending} was being sent when an earlier run ended. Check the chain first.`);
  log.data.sending = step;
  log.save();
}
/** Simulates and then sends one contract call with the CLI. */
async function send(step, identity, contract, fn, args, details = {}) {
  if (log.has(step)) { say(`• ${step}: already done`); return log.get(step).result; }
  const run = (mode) => spawnSync('stellar', ['contract', 'invoke', '--id', contract, ...sourceArgs(identity), ...NET, `--send=${mode}`, '--', fn, ...args], { encoding: 'utf8' });
  const sim = run('no');
  if (sim.status !== 0) stop(`${step} is refused in simulation:\n${sim.stderr.slice(0, 600)}`);
  sending(step);
  const res = run('yes');
  const hash = res.stderr.match(/\b[0-9a-f]{64}\b/)?.[0];
  if (res.status !== 0 || !hash) stop(`${step} did not finish${hash ? ` (${hash})` : ''}:\n${res.stderr.slice(0, 600)}`);
  const result = num(res.stdout.trim() || '0').toString();
  await record(step, hash, { actor: identity, contract, call: fn, result, ...details });
  return result;
}

/** The app opened as one wallet. `allow` is the only DAO call the stand-in signs, once. */
async function open(browser, w, { tab = 'governance', allow = null } = {}) {
  const address = w.address ?? addressOf(w.id);
  const page = await (await browser.createBrowserContext()).newPage();
  const state = { signed: null, hash: null, blocked: new Set(), errors: [] };
  page.on('pageerror', (e) => state.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /failed|error/i.test(m.text()) && !/ERR_FAILED|net::|Failed to load resource|firebase|firestore/i.test(m.text())) state.errors.push(m.text().slice(0, 300)); });
  await page.setViewport({ width: w.width, height: w.height, isMobile: w.width < 500, hasTouch: w.width < 500, deviceScaleFactor: w.width < 500 ? 2 : 1 });
  await page.exposeFunction('__testWalletSign', (xdr) => {
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    const [op] = tx.operations;
    const invoke = op.func.invokeContract();
    const call = [Address.fromScAddress(invoke.contractAddress()).toString(), invoke.functionName().toString(), ...invoke.args().map((a) => String(scValToNative(a)))];
    if (!allow || state.signed || tx.source !== address || tx.operations.length !== 1 || JSON.stringify(call) !== JSON.stringify([DAO, ...allow])) throw new Error(`test wallet refuses ${call.join(' ')}`);
    sending(allow.step);
    tx.sign(Keypair.fromSecret(secretOf(w.id)));
    state.signed = tx.toXDR();
    return state.signed;
  });
  await page.evaluateOnNewDocument((who, startTab) => {
    const set = (k, v) => localStorage.setItem(`typhoon_vault_${k}`, v);
    set('network', 'testnet'); set('isWalletConnected', 'true'); set('walletAddress', who); set('walletId', 'freighter');
    set(`legal_consent_testnet_${who}`, 'true'); set(`role_testnet_${who}`, 'farmer'); set('activeTab', startTab);
    set(`testnet_${who}`, JSON.stringify({
      farms: [], isVerified: true, hasAgreedToLegal: true, claims: [],
      profileForm: { farmerName: 'Test Wallet', region: 'Eastern Visayas', rsbsaNumber: 'test', phoneNumber: 'test', uploadedRsbsa: 'verified', uploadedValidId: 'verified', isSeekingAssistance: false },
    }));
    window.freighter = true;
    window.addEventListener('message', async (e) => {
      const m = e.data;
      if (e.source !== window || m?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
      const reply = (body) => window.postMessage({ source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId: m.messageId, ...body }, location.origin);
      if (m.type === 'SUBMIT_TRANSACTION') {
        try { reply({ signedTransaction: await window.__testWalletSign(m.transactionXdr), signerAddress: who }); } catch (err) { reply({ signedTransaction: '', signerAddress: '', apiError: { code: -1, message: String(err.message) } }); }
      } else reply({ isConnected: true, isAllowed: true, publicKey: who, network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015', networkDetails: { network: 'TESTNET', networkUrl: 'https://horizon-testnet.stellar.org', networkPassphrase: 'Test SDF Network ; September 2015', sorobanRpcUrl: 'https://soroban-testnet.stellar.org' } });
    });
  }, address, tab);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    const block = () => { state.blocked.add(`${req.method()} ${url.hostname}`); return req.abort(); };
    if (/posthog|firestore|identitytoolkit|googleapis\.com$/.test(url.hostname) && !/^fonts\./.test(url.hostname)) return block();
    if (url.hostname === 'soroban-testnet.stellar.org' && req.method() === 'POST') {
      const call = JSON.parse(req.postData());
      if (READ_METHODS.has(call.method)) return req.continue();
      if (call.method === 'sendTransaction' && state.signed && call.params.transaction === state.signed && !state.hash) {
        state.hash = TransactionBuilder.fromXDR(state.signed, Networks.TESTNET).hash().toString('hex');
        return req.continue();
      }
      return block();
    }
    return ['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? req.continue() : block();
  });
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  return { page, state, address };
}

const hasText = (page, text, timeout = 45_000) => page.waitForFunction((t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()), { timeout, polling: 250 }, text)
  .catch(async () => { await shot(page, 'FAILED', String(Date.now())); stop(`"${text}" never appeared`); });
const clickButton = (page, pattern) => page.evaluate((p) => {
  const b = [...document.querySelectorAll('button')].find((x) => new RegExp(p, 'i').test(x.innerText.trim()) && !x.disabled);
  if (!b) throw new Error(`no enabled button ${p}`);
  b.scrollIntoView({ block: 'center' });
  b.click();
}, pattern);
/** Reports anything wider than the screen or cut off, the usual phone bug. */
const overflow = (page) => page.evaluate(() => ({ page: document.documentElement.scrollWidth, screen: innerWidth }));
async function shot(page, name, label, selector) {
  if (selector) await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), selector);
  await new Promise((r) => setTimeout(r, 700));
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `${name}-${label}.png`);
  await page.screenshot({ path: file });
  const o = await overflow(page);
  say(`  shot ${path.basename(file)}${o.page > o.screen ? `  WIDER THAN THE SCREEN: ${o.page} > ${o.screen}` : ''}`);
}
const each = async (fn) => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  try { for (const w of WALLETS) await fn(browser, w); } finally { await browser.close(); }
};
const report = (w, s) => { if (s.errors.length) say(`  ${w.label} page errors:`, [...new Set(s.errors)]); };

const stages = {
  async empty() {
    if (view(DAO, 'get_proposal_count').replace(/"/g, '') !== '0') stop('the DAO already has proposals');
    await each(async (browser, w) => {
      const { page, state } = await open(browser, w);
      await hasText(page, 'No proposals found');
      await shot(page, '1-empty', w.label);
      // The form as the DAO admin sees it. Nothing is submitted.
      const admin = await open(browser, { ...w, address: addressOf(ID.deployer) });
      await hasText(admin.page, 'Role: Admin');
      await clickButton(admin.page, '^New Proposal$');
      await admin.page.waitForSelector('select');
      await admin.page.select('select', 'UpdateDisputeWindow');
      await admin.page.type('#hold-time', '15');
      await shot(admin.page, '2-hold-time-form', w.label, '#hold-time');
      report(w, state); report(w, admin.state);
    });
  },

  async prepare() {
    for (const w of WALLETS) {
      const a = addressOf(w.id);
      if (!log.has(`screen_test_deposit_${w.id}`) && (walletShares(a) !== 0n || locked(a))) stop(`${w.id} already has shares`);
    }
    for (const w of WALLETS) {
      const shares = await send(`screen_test_deposit_${w.id}`, w.id, VAULT, 'deposit_reinsurance', ['--lp', addressOf(w.id), '--amount', DEPOSIT.toString()], { amountStroops: DEPOSIT.toString() });
      if (walletShares(addressOf(w.id)) !== BigInt(shares)) stop(`${w.id} does not hold exactly the ${shares} new shares`);
      say(`  ${w.id}: ${shares} shares`);
    }
    const admin = addressOf(ID.deployer);
    const id = await send('screen_test_proposal', ID.deployer, DAO, 'create_proposal', ['--creator', admin, '--description', 'Screen test: keep the payout hold time at 10 minutes', '--action_type', 'UpdateDisputeWindow',
      '--param_value', '600', '--param_region', 'none', '--param_oracle', admin, '--param_oracle_active', '0', '--duration_ledgers', String(VOTING_LEDGERS)]);
    if (id !== '1') stop(`the proposal is number ${id}, expected 1`);
  },

  async vote() {
    await each(async (browser, w) => {
      const step = `screen_test_vote_${w.id}`;
      if (log.has(step)) return say(`• ${step}: already done`);
      const shares = BigInt(log.get(`screen_test_deposit_${w.id}`).result);
      const allow = Object.assign(['vote', addressOf(w.id), '1', String(w.vote === 'For')], { step });
      const { page, state, address } = await open(browser, w, { allow });
      await hasText(page, 'Payout hold time → 10 minutes');
      await shot(page, '3-before-vote', w.label);
      await clickButton(page, `^Vote ${w.vote}$`);
      await hasText(page, 'Your shares will be locked');
      await shot(page, '4-lock-warning', w.label);
      if (state.signed) stop('something was signed before the warning was accepted');
      await clickButton(page, `^Lock & vote ${w.vote}$`);
      await hasText(page, 'Vote confirmed on-chain', 90_000);
      await record(step, state.hash, { actor: w.id, contract: DAO, call: 'vote', support: w.vote === 'For', through: 'the app' });
      await hasText(page, `You voted ${w.vote}`);
      await page.waitForSelector('[data-testid=locked-shares]');
      if (!(await page.$eval('[data-testid=locked-shares] button', (b) => b.disabled))) stop('the unlock button is enabled while voting is open');
      await shot(page, '5-locked-shares', w.label, '[data-testid=locked-shares]');
      const lock = locked(address);
      if (walletShares(address) !== 0n || BigInt(lock.shares) !== shares) stop(`${w.id} should have all ${shares} shares locked, has ${JSON.stringify(lock)}`);
      say(`  ${w.id}: ${lock.shares} shares locked until ledger ${lock.unlock_ledger}`);
      const vault = await open(browser, w, { tab: 'vault' });
      await vault.page.waitForSelector('[data-testid=locked-stake-note]', { timeout: 45_000 }).catch(() => {});
      await shot(vault.page, '6-vault-page', w.label, '[data-testid=locked-stake-note]');
      report(w, state); report(w, vault.state);
    });
    say('Votes:', view(DAO, 'get_vote_summary', ['--proposal_id', '1']));
  },

  /** For screens changed after the votes. No call is allowed, so nothing can be signed. */
  async preview() {
    await each(async (browser, w) => {
      const { page, state } = await open(browser, { ...w, address: addressOf(ID.funder) });
      await hasText(page, 'Payout hold time → 10 minutes');
      await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Vote For$/i.test(b.innerText.trim())).setAttribute('data-shot', 'vote'));
      await shot(page, '3-before-vote', w.label, '[data-shot=vote]');
      await clickButton(page, `^Vote ${w.vote}$`);
      await hasText(page, 'Your shares will be locked');
      await shot(page, '4-lock-warning', w.label);
      const voter = await open(browser, w, { tab: 'vault' });
      await voter.page.waitForSelector('[data-testid=locked-stake-note]', { timeout: 45_000 });
      await shot(voter.page, '6-vault-page', w.label, '[data-testid=locked-stake-note]');
      const gov = await open(browser, w);
      await hasText(gov.page, `You voted ${w.vote}`);
      await gov.page.waitForSelector('[data-testid=locked-shares]');
      await shot(gov.page, '5-locked-shares', w.label, '[data-testid=locked-shares]');
      report(w, state);
    });
  },

  /** The Vault page as an LP sees it. Read-only, as freighter_wallet. */
  async 'vault-page'() {
    await each(async (browser, w) => {
      const { page, state } = await open(browser, { ...w, address: addressOf(ID.funder) }, { tab: 'vault' });
      await hasText(page, 'Your Reinsurance Positions');
      await page.evaluate(() => [...document.querySelectorAll('h3')].find((h) => /Your Reinsurance Positions/i.test(h.textContent)).setAttribute('data-shot', 'positions'));
      const made = await page.evaluate(() => document.body.innerText.match(/Swiss Re|Luzon Agri|Asian Development|Protocol Reserves|APY/gi));
      if (made) stop(`the page still shows ${made}`);
      await page.addStyleTag({ content: '[data-shot=positions] { scroll-margin-top: 110px }' });
      await page.evaluate(() => document.querySelector('[data-shot=positions]').scrollIntoView({ block: 'start' }));
      await shot(page, '6-vault-page', w.label);
      report(w, state);
    });
  },

  async unlock() {
    const deadline = Number(locked(addressOf(WALLETS.find((w) => !log.has(`screen_test_unlock_${w.id}`))?.id ?? WALLETS[0].id))?.unlock_ledger ?? 0);
    const now = (await server.getLatestLedger()).sequence;
    if (now <= deadline) stop(`voting is open for ${deadline - now + 1} more ledgers`);
    await each(async (browser, w) => {
      const step = `screen_test_unlock_${w.id}`;
      if (log.has(step)) return say(`• ${step}: already done`);
      const shares = BigInt(log.get(`screen_test_deposit_${w.id}`).result);
      const { page, state, address } = await open(browser, w, { allow: Object.assign(['withdraw_locked_shares', addressOf(w.id)], { step }) });
      await hasText(page, 'You can take your shares back now');
      await shot(page, '7-ready-to-unlock', w.label, '[data-testid=locked-shares]');
      await clickButton(page, 'Get my shares back$');
      await hasText(page, 'Your shares are back in your wallet', 90_000);
      await record(step, state.hash, { actor: w.id, contract: DAO, call: 'withdraw_locked_shares', result: shares.toString(), through: 'the app' });
      await page.waitForFunction(() => !document.querySelector('[data-testid=locked-shares]'), { timeout: 45_000 });
      await shot(page, '8-shares-back', w.label);
      if (walletShares(address) !== shares || locked(address)) stop(`${w.id} did not get all ${shares} shares back`);
      say(`  ${w.id}: all ${shares} shares are back in the wallet, nothing left in the DAO`);
      report(w, state);
    });
    if (walletShares(DAO) !== 0n) stop('the DAO still holds shares');
    say(`Proposal 1 is ${view(DAO, 'get_proposal_status', ['--proposal_id', '1'])}; the DAO holds 0 shares`);
  },

  async finish() {
    for (const w of WALLETS) {
      const shares = log.get(`screen_test_deposit_${w.id}`).result;
      const paid = await send(`screen_test_withdraw_${w.id}`, w.id, VAULT, 'withdraw_reinsurance', ['--lp', addressOf(w.id), '--shares', shares], { shares });
      say(`  ${w.id}: withdrew ${shares} shares for ${Number(paid) / 1e7} XLM, shares left ${walletShares(addressOf(w.id))}`);
    }
  },
};

const stage = process.argv[2];
if (!Object.hasOwn(stages, stage ?? '')) {
  console.error(`Usage: node scripts/month2/vote_screens.mjs <${Object.keys(stages).join(' | ')}>`);
  process.exit(2);
}
try {
  if (DAO !== log.data.newDao) stop(`scripts point at ${DAO}, the new DAO is ${log.data.newDao}`);
  await stages[stage]();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
