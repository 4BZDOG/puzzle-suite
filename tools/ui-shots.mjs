#!/usr/bin/env node
// UI screenshots for review (ported from maths-suite; not a shared shell tool).
//
//   bash build.sh && node tools/ui-shots.mjs [outDir=ui-shots] [--log]
//
// Serves the repo root (build.sh writes bundle.js there), opens the app in headless Chromium at desktop and tablet widths,
// and saves a PNG of each state worth looking at before a UI change merges: the
// sidebar with the usage meter, the Plan and usage dialog (free, nearly full,
// Pro, dark), on desktop and tablet. CI runs it after the contrast check and
// uploads the folder as the "ui-screenshots" artifact of the run. With --log it
// also prints each picture as a JPEG in the job log ("UISHOT <name> <base64>"),
// for a reviewer who can read the run's log but not download its artifacts:
//   gh api repos/OWNER/REPO/actions/jobs/JOB/logs | grep UISHOT
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, statSync, createReadStream } from 'node:fs';
import { join, resolve, extname, normalize, sep } from 'node:path';
import { recordLocalExport, LOCAL_USAGE_KEY } from '../payments/usage.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const LOG = args.includes('--log');
const OUT = args.find(a => !a.startsWith('--')) || 'ui-shots';
const ROOT = resolve('.');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

function serve() {
    const server = createServer((req, res) => {
        let path;
        try { path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)); } catch { res.writeHead(400); res.end(); return; }
        const file = join(ROOT, path);
        if (!file.startsWith(ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
        createReadStream(file).pipe(res);
    });
    return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

const SESSION_KEY = 'puzzleSuiteBilling_v1';
const used = copies => recordLocalExport(null, { copies });
const copies = n => `const b = document.getElementById('bulkCount'); b.value = ${n}; b.dispatchEvent(new Event('input', { bubbles: true }))`;

// name, viewport, stored data, steps in the page after load
const SHOTS = [
    { name: 'desktop-output-tab', vw: [1440, 900], usage: used(3), steps: ["switchTab('export')"] },
    { name: 'desktop-output-2-copies', vw: [1440, 900], usage: used(6), steps: ["switchTab('export')", copies(2)] },
    { name: 'desktop-over-week', vw: [1440, 900], usage: used(4), steps: ["switchTab('export')", copies(3)] },
    { name: 'desktop-dialog-free', vw: [1440, 900], usage: used(4), steps: ['openPlanDialog()'] },
    { name: 'desktop-dialog-prompt', vw: [1440, 900], usage: used(2), steps: ["showUpgradePrompt('The Free plan holds up to 30 words in one puzzle set. Pro holds up to 50.', 'large_word_list')"] },
    { name: 'desktop-dialog-yearly', vw: [1440, 900], usage: used(9), steps: ['openPlanDialog()', "setPlanInterval('yearly')"] },
    { name: 'desktop-dialog-pro', vw: [1440, 900], session: { tier: 'pro' }, usage: used(37), steps: ['openPlanDialog()'] },
    { name: 'desktop-dark-dialog', vw: [1440, 900], dark: true, usage: used(6), steps: ['openPlanDialog()'] },
    { name: 'desktop-dark-sidebar', vw: [1440, 900], dark: true, usage: used(6), steps: ["switchTab('export')"] },
    { name: 'desktop-pro-sidebar', vw: [1440, 900], session: { tier: 'pro' }, usage: used(37), steps: ["switchTab('export')"] },
    { name: 'desktop-free-out-of-copies', vw: [1440, 900], usage: used(15), steps: ["switchTab('export')"] },
    { name: 'desktop-export-refused', vw: [1440, 900], usage: used(5), steps: ["openPlanDialog({ notice: 'You have used all the copies for this week. Your weekly allowance resets on Monday 21 December. Pro allows 60 a week.' })"] },
    { name: 'tablet-landscape', vw: [1024, 768], usage: used(3), steps: ["switchTab('export')"] },
    { name: 'tablet-portrait-dialog', vw: [820, 1180], usage: used(3), steps: ['openPlanDialog()'] },
];

mkdirSync(OUT, { recursive: true });
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}/puzzle-suite.html`;
const browser = await chromium.launch();
let failed = 0;
for (const shot of SHOTS) {
    const ctx = await browser.newContext({ viewport: { width: shot.vw[0], height: shot.vw[1] } });
    await ctx.addInitScript(([k, v, sk, s]) => {
        localStorage.setItem(k, v);
        if (s) localStorage.setItem(sk, JSON.stringify({ userId: null, token: null, expiresAt: null, featureOverrides: null, ...s }));
    }, [LOCAL_USAGE_KEY, shot.usage ?? '', SESSION_KEY, shot.session ?? null]);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    await page.waitForFunction(() => !document.getElementById('loading-overlay') || getComputedStyle(document.getElementById('loading-overlay')).display === 'none' || document.getElementById('loading-overlay').style.opacity === '0', null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1200);
    if (shot.dark) await page.evaluate(() => { if (document.body.getAttribute('data-theme') !== 'dark') window.toggleDarkMode(); });
    for (const step of shot.steps) { await page.evaluate(step); await page.waitForTimeout(250); }
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(OUT, `${shot.name}.png`) });
    if (LOG) {
        const jpg = await page.screenshot({ type: 'jpeg', quality: 70 });
        console.log(`UISHOT ${shot.name} ${jpg.toString('base64')}`);
    }
    if (errors.length) { failed++; console.log(`✗ ${shot.name}: ${errors.join(' | ')}`); } else console.log(`✓ ${shot.name}`);
    await ctx.close();
}
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
