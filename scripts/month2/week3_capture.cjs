// Opens /transparency in real Chrome, compares every entry with the Month 1,
// Week 1 and Week 2 evidence files, and saves screenshots. READ-ONLY: no wallet,
// no key, and any RPC call that is not a read is blocked and fails the run.
//
//   APP_URL=http://localhost:5191 node scripts/month2/week3_capture.cjs
//
// Real data, except files starting with "mocked-": no alert or hold was active
// when these were taken, so that picture adds one invented alert and one
// invented hold, and carries a yellow label saying so.
const fs = require('node:fs');
const path = require('node:path');
const { xdr, nativeToScVal, scValToNative, SorobanDataBuilder } = require('@stellar/stellar-sdk');
const root = path.join(__dirname, '..', '..');
const puppeteer = require(process.env.PUPPETEER || path.join(root, 'oracle-scraper', 'node_modules', 'puppeteer-core'));

const APP = (process.env.APP_URL || 'http://localhost:5191').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = process.env.SHOT_DIR || path.join(root, 'month2', 'screenshots', 'week3');
const READS = new Set(['simulateTransaction', 'getHealth', 'getEvents', 'getLatestLedger', 'getNetwork', 'getLedgerEntries']);
const SIZES = [['desktop', 1280, 900], ['phone390', 390, 844]];
const EVENTS = '/api/transparency/events';
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

/** backend: pass, down or slow. mock: answers some vault reads. */
async function open(browser, [, width, height], { backend = 'pass', mock, seedEvents } = {}) {
  const context = await browser.createBrowserContext(); // like a private window
  const page = await context.newPage();
  await page.setViewport({ width, height });
  page.sent = [];
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (url.includes(EVENTS)) {
      if (backend === 'down') return req.abort();
      if (backend === 'slow') return void setTimeout(() => req.continue().catch(() => {}), 14_000);
      if (seedEvents) return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(seedEvents) });
    }
    if (url.includes('soroban-testnet') && req.method() === 'POST') {
      const body = JSON.parse(req.postData());
      if (!READS.has(body.method)) { page.sent.push(body.method); return req.abort(); }
      if (mock && body.method === 'simulateTransaction') {
        const call = xdr.TransactionEnvelope.fromXDR(body.params.transaction, 'base64').v1().tx().operations()[0].body().invokeHostFunctionOp().hostFunction().invokeContract();
        const value = mock(call.functionName().toString(), call.args().map(scValToNative));
        if (value !== undefined) return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { latestLedger: 1, minResourceFee: '1', transactionData: new SorobanDataBuilder().build().toXDR('base64'), events: [], results: [{ auth: [], xdr: value.toXDR('base64') }] } }) });
      }
    }
    return req.continue();
  });
  await page.goto(`${APP}/transparency`, { waitUntil: 'domcontentloaded' });
  return page;
}
const has = (page, text, timeout = 45_000) => page.waitForFunction((t) => document.body.innerText.includes(t), { timeout }, text).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
const section = (page, id, name) => page.$(`section[aria-labelledby="${id}"]`).then((s) => s.screenshot({ path: path.join(OUT, `${name}.png`) }));

function evidence() {
  const out = {};
  for (const [key, file] of [['m1', 'week4-e2e-testnet.json'], ['w1', 'month2-week1-testnet.json'], ['w2', 'month2-week2-testnet.json']]) {
    const walk = (o) => { if (o && typeof o === 'object') { if (o.txHash) out[`${key}.${o.step}`] = o; Object.values(o).forEach(walk); } };
    walk(JSON.parse(fs.readFileSync(path.join(root, 'contracts', 'deployments', file), 'utf8')));
  }
  return out;
}
const manila = (iso) => new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/** What each section must show, written from the evidence files. */
async function compare(page) {
  const e = evidence();
  const rows = await page.$$eval('main section li', (items) => items.map((li) => ({
    section: li.closest('section').getAttribute('aria-labelledby'), text: li.innerText, links: [...li.querySelectorAll('a')].map((a) => a.href.split('/').pop()),
  })));
  const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  const wallet = JSON.parse(fs.readFileSync(path.join(root, 'contracts/deployments/week4-e2e-testnet.json'), 'utf8')).wallet;
  const expected = [
    ['alerts', 'w1.oracle_set_storm_alert', ['Eastern Visayas', 'SIMULATED', 'Lifted on'], 'w1.oracle_clear_storm_alert'],
    ['alerts', 'w1.guardian_set_storm_alert', ['Bicol Region', 'GUARDIAN_TEST', 'Lifted on'], 'w1.guardian_clear_storm_alert'],
    ['holds', 'w2.a_report', ['W2A_669705be11e59713', 'Reported damage: 80%', 'Window ended, open for claims', `Review period ended: ${manila('2026-12-25T09:53:09Z')}`]],
    ['holds', 'w2.b_false_report', ['W2B_45405a0fb535217b', 'Reported damage: 100%', 'Cancelled by guardians'], 'w2.b_cancel'],
    ['holds', 'w2.b_clean_report', ['W2B_45405a0fb535217b', 'Reported damage: 40%', 'Window ended, open for claims', `Review period ended: ${manila('2026-12-25T14:41:49Z')}`]],
    ['cancellations', 'w2.b_cancel', ['W2B_45405a0fb535217b', 'Eastern Visayas']],
    ...[1, 2, 3].map((n) => ['verifications', `w1.verify_farmer_user_${n}`, [short(e[`w1.verify_farmer_user_${n}`].farmer), 'Verified', 'Team test']]),
    ['verifications', 'm1.verify_farmer', [short(wallet), 'Verified', 'Month 1']],
    ['claims', 'w2.a_claim', [short(e['w1.verify_farmer_user_1'].farmer), 'W1_FARM_1', 'Amount paid: 200 XLM', 'Reported damage: 80%']],
    ['claims', 'w2.b_claim', [short(e['w1.verify_farmer_user_2'].farmer), 'W1_FARM_2', 'Amount paid: 100 XLM', 'Reported damage: 40%']],
    ['claims', 'm1.passkey_claim_payout', [short(wallet), 'TYFI_COOP_FARM_01', 'Amount paid: 170 XLM', 'Month 1']],
    ['claims', 'm1.passkey_claim_payout_noir', [short(wallet), 'TYFI_COOP_FARM_02', 'Amount paid: 212.5 XLM', 'Month 1']],
  ];
  for (const [where, key, texts, endedBy] of expected) {
    const found = rows.filter((r) => r.section === where && r.links[0] === e[key].txHash);
    // `closedAt` is the ledger time. Older steps only have the script's own clock, a few seconds later.
    const times = e[key].closedAt ? [manila(e[key].closedAt)] : [0, 20_000].map((ms) => manila(new Date(Date.parse(e[key].at) - ms)));
    const missing = found.length === 1 ? [...texts.filter((t) => !found[0].text.includes(t)), ...(times.some((t) => found[0].text.includes(t)) ? [] : [times[0]]), ...(endedBy && found[0].links[1] !== e[endedBy].txHash ? [endedBy] : []), ...(!endedBy && found[0].links.length !== 1 ? ['unexpected second link'] : [])] : [`${found.length} rows`];
    check(missing.length === 0, `${where}: ${key} ${e[key].txHash.slice(0, 8)}${missing.length ? ` missing ${missing.join(' | ')}` : ''}`);
  }
  check(rows.length === expected.length, `${rows.length} entries on the page, ${expected.length} in the evidence files`);
  return [...new Set(rows.flatMap((r) => r.links))];
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const pages = [];
  try {
    await Promise.all(SIZES.map(async (size) => {
      const page = await open(browser, size);
      pages.push(page);
      check(await has(page, 'All 18 regions were checked'), `${size[0]}: all 18 regions checked`);
      check(await has(page, 'Window ended, open for claims'), `${size[0]}: holds read from the vault`);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(wide <= 0, `${size[0]}: no sideways scrolling (${wide}px)`);
      if (size[0] === 'desktop') page.hashes = await compare(page);
      await shot(page, `page-${size[0]}`);
      for (const id of ['alerts', 'holds', 'cancellations', 'verifications', 'claims']) await section(page, id, `${id}-${size[0]}`);
      if (size[0] === 'phone390') {
        for (const lang of ['tl', 'ceb', 'war']) {
          await page.select('select', lang);
          const s = await page.evaluate(() => [document.documentElement.lang, document.documentElement.scrollWidth - document.documentElement.clientWidth, /transparency\./.test(document.body.innerText)]);
          check(s[0] === lang && s[1] <= 0 && !s[2], `phone390: ${lang} fits and is complete`);
        }
        return;
      }
      // Keyboard: every link and control is reached in order, and shows focus.
      const total = await page.$$eval('a[href], button, select', (x) => x.length);
      await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
      const seen = new Set();
      let hidden = 0;
      for (let i = 0; i < total; i++) {
        await page.keyboard.press('Tab');
        const f = await page.evaluate(() => { const a = document.activeElement; a.dataset.seen ??= Math.random(); return [a.dataset.seen, a.tagName, getComputedStyle(a).outlineStyle]; });
        seen.add(f[0]);
        if (f[2] === 'none') hidden++;
      }
      check(seen.size === total && hidden === 0, `keyboard reaches ${seen.size} of ${total} controls, ${hidden} without visible focus`);
      const a11y = await page.evaluate(() => ({
        h1: document.querySelectorAll('h1').length, main: document.querySelectorAll('main').length, live: !!document.querySelector('[role=status][aria-live]'),
        unnamed: [...document.querySelectorAll('a,button,select')].filter((x) => !(x.innerText || x.closest('label')?.innerText || '').trim()).length,
        loose: [...document.querySelectorAll('svg')].filter((x) => x.getAttribute('aria-hidden') !== 'true').length,
      }));
      check(a11y.h1 === 1 && a11y.main === 1 && a11y.live && !a11y.unnamed && !a11y.loose, `structure for screen readers ${JSON.stringify(a11y)}`);
    }));

    await Promise.all([
      (async () => {
        const page = await open(browser, SIZES[0], { backend: 'down' });
        pages.push(page);
        check(await has(page, 'Only events from the last 7 days are shown'), 'backend down: says only 7 days are shown');
        const text = await page.evaluate(() => document.body.innerText);
        check(!text.includes('Month 1') && !text.includes('SIMULATED'), 'backend down: shows nothing older than the RPC keeps');
      })(),
      (async () => {
        const page = await open(browser, SIZES[0], { backend: 'slow' });
        pages.push(page);
        const t0 = Date.now();
        check(await has(page, 'Older entries are still loading', 13_000), `slow backend: recent events after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
        check(await has(page, 'Amount paid: 212.5 XLM', 30_000) && !(await page.evaluate(() => document.body.innerText.includes('still loading'))), 'slow backend: older entries appear once it answers');
      })(),
      (async () => {
        // Mocked: one alert and one hold that ends in 40 seconds.
        const now = Math.floor(Date.now() / 1000);
        const [created, release] = [now - 560, now + 40];
        const u64 = (n) => nativeToScVal(BigInt(n), { type: 'u64' });
        const struct = (o) => xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k] })));
        const at = new Date(created * 1000).toISOString();
        const ev = (n, type, data, txHash) => ({ id: `009999999999999999${n}-0000000000`, type, ledger: 1, at, txHash, region: 'Bicol_Region', typhoonId: 'MOCKED', data, source: 'rpc' });
        const hash = '0'.repeat(64);
        let settled = false;
        const page = await open(browser, SIZES[1], {
          seedEvents: { contractId: 'CARODUWJWUBI5UPKQCAVGT7GXKJN65ZDVEOPSYCWPBGC6F5MYQJXCQZR', nextBefore: null, gaps: [], savedRecordsOnly: false, lastLedger: 1, lastUpdatedAt: new Date().toISOString(), events: [ev(3, 'storm_alert_set', { expiresAt: now + 7200 }, hash), ev(2, 'consensus_reached', { damagePercent: 60 }, hash), ev(1, 'hold_created', { releaseAt: release }, hash)] },
          mock: (fn, args) => {
            if (fn === 'get_storm_alert' && args[0] === 'Bicol_Region') return struct({ typhoon_id: xdr.ScVal.scvSymbol('MOCKED'), set_at: u64(created), expires_at: u64(now + 7200), set_by: xdr.ScVal.scvSymbol('x') });
            if (fn === 'get_consensus_hold') return struct({ release_at: u64(release), created_at: u64(created), cancelled: xdr.ScVal.scvBool(false), released: xdr.ScVal.scvBool(false) });
            if (fn === 'is_claimable') return xdr.ScVal.scvBool(settled);
          },
        });
        pages.push(page);
        check(await has(page, 'Time left:', 15_000), 'mocked hold: countdown is shown');
        check(await has(page, 'Storm alert for Bicol Region, storm MOCKED. It ends on', 15_000), 'mocked alert: shown as active');
        await page.evaluate(() => { const d = document.createElement('p'); d.textContent = 'MOCKED: invented alert and hold, for layout only'; d.style.cssText = 'background:#facc15;color:#000;font-weight:800;padding:12px;margin:0'; document.body.prepend(d); });
        await shot(page, 'mocked-active-alert-and-hold-phone390');
        check(await has(page, 'Checking the vault', 50_000), 'mocked hold: at zero it asks the vault and does not open by itself');
        settled = true;
        check(await has(page, 'Window ended, open for claims', 15_000), 'mocked hold: opens once the vault says so');
      })(),
    ]);
    // The links that lead here: landing page, and the app menu at both sizes.
    await Promise.all([['landing page', SIZES[0], false], ['app menu', SIZES[0], true], ['app menu', SIZES[1], true]].map(async ([name, size, signedIn]) => {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setViewport({ width: size[1], height: size[2] });
      // The app may save a profile once someone is signed in, so nothing leaves this computer.
      await page.setRequestInterception(true);
      page.on('request', (req) => (/^(data|blob):/.test(req.url()) || req.url().startsWith(APP) ? req.continue() : req.abort()));
      if (signedIn) await page.evaluateOnNewDocument((farmer) => {
        const session = {
          network: 'testnet', isWalletConnected: 'true', walletAddress: farmer, [`legal_consent_testnet_${farmer}`]: 'true', [`role_testnet_${farmer}`]: 'farmer',
          [`testnet_${farmer}`]: JSON.stringify({ farms: [], isVerified: true, hasAgreedToLegal: true, claims: [], profileForm: { farmerName: 'Demo Farmer', region: 'Eastern Visayas', rsbsaNumber: 'demo', phoneNumber: 'demo', uploadedRsbsa: 'verified', uploadedValidId: 'verified', isSeekingAssistance: false } }),
        };
        for (const [k, v] of Object.entries(session)) localStorage.setItem(`typhoon_vault_${k}`, v);
      }, evidence()['w1.verify_farmer_user_1'].farmer);
      await page.goto(APP, { waitUntil: 'domcontentloaded' });
      const visible = () => page.waitForFunction(() => [...document.querySelectorAll('a[href="/transparency"]')].some((a) => a.offsetParent && a.getBoundingClientRect().height >= 20), { timeout: 15_000 }).then(() => true, () => false);
      if (signedIn && size[1] < 768) {
        await page.waitForFunction(() => document.querySelector('button[aria-label="Open menu"]'), { timeout: 15_000 }).catch(() => {});
        await page.evaluate(() => document.querySelector('button[aria-label="Open menu"]')?.click());
      }
      const ok = await visible();
      if (ok) await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.evaluate(() => [...document.querySelectorAll('a[href="/transparency"]')].find((a) => a.offsetParent).click())]);
      check(ok && page.url().endsWith('/transparency'), `${name}, ${size[0]}: link opens the page`);
    }));
    check(pages.every((p) => p.sent.length === 0), 'no request tried to send anything');

    const links = pages.find((p) => p.hashes).hashes;
    const found = await Promise.all(links.map((h) => fetch(`https://api.stellar.expert/explorer/testnet/tx/${h}`).then(async (r) => r.ok && (await r.json()).hash === h, () => false)));
    check(found.every(Boolean), `Stellar Expert knows ${found.filter(Boolean).length} of ${links.length} linked transactions`);
  } finally {
    await browser.close();
  }
  console.log(failures.length ? `${failures.length} FAILED` : 'All checks passed.');
  process.exitCode = failures.length ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
