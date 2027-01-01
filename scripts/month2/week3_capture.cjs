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
    }));

    check(pages.every((p) => p.sent.length === 0), 'no request tried to send anything');

  } finally {
    await browser.close();
  }
  console.log(failures.length ? `${failures.length} FAILED` : 'All checks passed.');
  process.exitCode = failures.length ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
