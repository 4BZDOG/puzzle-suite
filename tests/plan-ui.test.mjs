// The plan and usage markup: the ids ui/planDashboard.js and main.js fill, the
// data-feature marks on locked options, and no trace of the old licence modal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FEATURE } from '../payments/config.js';

const html = readFileSync(new URL('../puzzle-suite.html', import.meta.url), 'utf8');
const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');

test('every data-feature in the markup names a real feature', () => {
    const used = [...html.matchAll(/data-feature="([^"]+)"/g)].map(m => m[1]);
    assert.ok(used.length > 0, 'the premium font options carry data-feature');
    const known = new Set(Object.values(FEATURE));
    for (const key of used) assert.ok(known.has(key), `${key} is not in FEATURE`);
});

test('the plan pill, usage meter and Plan and usage dialog are in the page', () => {
    for (const id of ['plan-pill', 'usage-dock', 'usage-dock-meter', 'usage-dock-note', 'plan-dialog',
        'pd-lead', 'pd-notice', 'pd-plans', 'usage-dock-offer', 'usage-dock-cta', 'pd-month', 'pd-week', 'pd-plan-table', 'pd-plan-action', 'account-panel',
        'signin-email', 'bulk-limit-hint', 'bulkCount']) {
        assert.match(html, new RegExp(`id="${id}"`), `#${id} is missing`);
    }
});

test('the old licence-key modal and its handlers are gone', () => {
    assert.doesNotMatch(html, /license-modal|openLicenseModal|activateLicenseKey|lic-key-input/);
    assert.doesNotMatch(main, /licenseManager|openLicenseModal/);
});

test('the Export PDF button goes through the copy allowance', () => {
    assert.match(main, /exportPDF: exportWithAllowance/);
    assert.match(main, /reserveCopies\(copies/);
    assert.match(main, /releaseCopies\(r\.token, 0\)/);
});
