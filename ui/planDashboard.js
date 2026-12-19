// =============================================================
// ui/planDashboard.js — Usage meter (sidebar), plan pill (brand band) and the
// "Plan and usage" dialog
//
// Ported from maths-suite. Three views of one usage model (payments/usage.js usageView()):
//   - #plan-pill      the plan name in the brand band; opens the dialog
//   - #usage-dock     the meter above Export PDF: copies used this month, and the
//                     copies this export will use drawn on the same bar (hatched)
//   - #plan-dialog    a <dialog>: this month's and this week's copies, the plan
//                     table (Free and Pro, from the entitlements config), the
//                     upgrade or billing button, and the account card
//
// Stripe hooks are passed in by main.js (setPlanHandlers), so this file never
// starts a checkout itself and payments/stripe.js stays the one place that does.
// All text is set with textContent; nothing here comes from the network as HTML.
// =============================================================
import { TIER, COPY_ALLOWANCE, EXPORT_LIMITS, FEATURE, PRICING } from '../payments/config.js';
import { proPlanOptions } from '../payments/plans.js';
import { featureComparison } from '../payments/access.js';
import { formatResetDate } from '../payments/copies.js';
import { meterSentence, monthName, yearlySaving } from '../payments/usage.js';

// A bar with this many copies or fewer is drawn one cell per copy, like sheets
// in a tray; a larger allowance is drawn as one continuous bar.
const CELL_LIMIT = 20;

let _handlers = { upgrade: null, manageBilling: null };
let _interval = 'monthly';
let _lastView = null;
let _lastTier = TIER.FREE;

/** main.js passes the Stripe actions: upgrade(btn, interval), manageBilling(btn). */
export function setPlanHandlers(handlers) {
    _handlers = { ..._handlers, ...handlers };
}

const PLAN_NAMES = { [TIER.FREE]: 'Free', [TIER.PRO]: 'Pro', [TIER.ADMIN]: 'Admin' };

function _el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
}

/** "Two-Page Mode" → "Two-page mode"; words in capitals (CSV, PDF) stay. */
export function sentenceCase(label) {
    return label.split(' ').map((w, i) => {
        if (i === 0 || /^[A-Z0-9]{2,}$/.test(w)) return w;
        return w.toLowerCase();
    }).join(' ').replace(/-([A-Z])(?=[a-z])/g, (_, c) => `-${c.toLowerCase()}`);
}

const _copies = n => `${n} ${n === 1 ? 'copy' : 'copies'}`;

/**
 * Draw a meter into `host`: used copies solid, this export's copies hatched,
 * the rest empty. An export past the limit is drawn in the danger colour.
 * @param {HTMLElement} host
 * @param {{used:number, limit:number, pending:number, pct:number, pendingPct:number, over:boolean}} w
 * @param {string} label  accessible name
 */
export function drawMeter(host, w, label) {
    host.replaceChildren();
    host.classList.toggle('meter--over', w.over);
    host.setAttribute('role', 'meter');
    host.setAttribute('aria-valuemin', '0');
    host.setAttribute('aria-valuemax', String(w.limit));
    host.setAttribute('aria-valuenow', String(Math.min(w.used, w.limit)));
    host.setAttribute('aria-label', label);
    host.setAttribute('aria-valuetext', `${w.used} of ${w.limit} copies used`
        + (w.pending ? `; this export uses ${w.pending}` : ''));

    if (w.limit <= CELL_LIMIT) {
        host.classList.add('meter--cells');
        for (let i = 0; i < w.limit; i++) {
            const state = i < w.used ? 'used' : i < w.used + w.pending ? 'pending' : 'free';
            host.append(_el('span', `meter-cell meter-cell--${state}`));
        }
        return;
    }
    host.classList.remove('meter--cells');
    const used = _el('span', 'meter-fill meter-fill--used');
    used.style.width = `${w.pct}%`;
    const pending = _el('span', 'meter-fill meter-fill--pending');
    pending.style.width = `${w.pendingPct}%`;
    host.append(used, pending);
}

// ---- Brand band pill ----------------------------------------------

function _renderPill(tier) {
    const pill = document.getElementById('plan-pill');
    if (!pill) return;
    const name = PLAN_NAMES[tier] ?? 'Free';
    pill.textContent = name;
    pill.dataset.plan = tier;
    pill.title = `Your plan: ${name}. Open plan and usage`;
    pill.setAttribute('aria-label', `${name} plan. Open plan and usage`);
}

// ---- Sidebar meter --------------------------------------------------

function _renderDock(view) {
    const dock = document.getElementById('usage-dock');
    if (!dock) return;
    if (!view.capped) { dock.hidden = true; return; }
    dock.hidden = false;
    const m = view.month;
    const title = document.getElementById('usage-dock-title');
    const count = document.getElementById('usage-dock-count');
    const note  = document.getElementById('usage-dock-note');
    if (title) title.textContent = `Copies in ${monthName()}`;
    if (count) count.textContent = `${m.used} of ${m.limit}`;
    const meter = document.getElementById('usage-dock-meter');
    // The bar shows the month; it turns red when this export cannot go through,
    // even when it is the week's copies that run out first.
    if (meter) drawMeter(meter, { ...m, over: view[view.binding].over || (m.pending > 0 && view[view.binding].full) },
        `Copies used in ${monthName()}`);
    const s = meterSentence(view);
    if (note) { note.textContent = s.text; note.dataset.tone = s.tone; }
    dock.dataset.tone = s.tone;
}

// ---- Dialog ----------------------------------------------------------

function _windowBlock(id, heading, w, label) {
    const host = document.getElementById(id);
    if (!host) return;
    host.replaceChildren();
    host.append(_el('h3', 'pd-window-heading', heading));
    const figure = _el('p', 'pd-figure');
    figure.append(_el('span', 'pd-figure-num', String(w.used)), _el('span', 'pd-figure-of', ` of ${w.limit} copies`));
    host.append(figure);
    const meter = _el('div', 'meter');
    drawMeter(meter, { ...w, pending: 0, pendingPct: 0, over: w.used > w.limit }, label);
    host.append(meter);
    host.append(_el('p', 'pd-window-note',
        w.full ? `None left. The count restarts on ${formatResetDate(w.resetsOn)}.`
               : `${_copies(w.left)} left. The count restarts on ${formatResetDate(w.resetsOn)}.`));
}

function _renderUsage(view) {
    const usage = document.getElementById('pd-usage');
    if (!usage) return;
    const uncapped = document.getElementById('pd-uncapped');
    if (!view.capped) {
        usage.hidden = true;
        if (uncapped) uncapped.hidden = false;
        return;
    }
    usage.hidden = false;
    if (uncapped) uncapped.hidden = true;
    _windowBlock('pd-month', monthName(), view.month, `Copies used in ${monthName()}`);
    _windowBlock('pd-week', 'This week', view.week, 'Copies used this week');
}

function _renderLead(tier, view) {
    const lead = document.getElementById('pd-lead');
    if (!lead) return;
    const name = PLAN_NAMES[tier] ?? 'Free';
    let text = `You're on the ${name} plan.`;
    if (view.capped) {
        text += view.source === 'account'
            ? ' Copies are counted on your account, on every device.'
            : ' Copies are counted on this browser.';
    } else {
        text += ' It has no copy limit.';
    }
    lead.textContent = text;
}

function _cell(text, className) {
    const td = _el('td', className, text);
    return td;
}

function _renderPlans(tier) {
    const table = document.getElementById('pd-plan-table');
    if (!table) return;
    const pro = PRICING[TIER.PRO];
    const plan = pro.plans[_interval] ?? pro.plans.monthly;
    const isPro = tier === TIER.PRO;
    const isFree = tier === TIER.FREE;

    table.querySelectorAll('[data-col]').forEach(c => {
        c.classList.toggle('is-current', (c.dataset.col === 'free' && isFree) || (c.dataset.col === 'pro' && isPro));
    });
    const freeCap = document.getElementById('pd-cap-free');
    const proCap  = document.getElementById('pd-cap-pro');
    if (freeCap) freeCap.textContent = isFree ? 'Your plan' : '';
    if (proCap)  proCap.textContent  = isPro ? 'Your plan' : '';

    const body = table.querySelector('tbody');
    body.replaceChildren();
    const row = (label, free, proVal, cls) => {
        const tr = _el('tr', cls);
        const th = _el('th', null, label);
        th.scope = 'row';
        tr.append(th, _cell(free, 'pd-col-free'), _cell(proVal, 'pd-col-pro'));
        body.append(tr);
    };
    const f = COPY_ALLOWANCE[TIER.FREE], p = COPY_ALLOWANCE[TIER.PRO];
    const fx = EXPORT_LIMITS[TIER.FREE], px = EXPORT_LIMITS[TIER.PRO];
    row('Price', 'A$0', `${plan.priceLabel} ${plan.period}`, 'pd-row-price');
    row('Copies a month', String(f.month), String(p.month));
    row('Copies a week', String(f.week), String(p.week));
    row('Copies in one export', String(fx.copies), String(px.copies));
    row('Words in one puzzle set', String(fx.words), String(px.words));
    // Everything both plans have goes in one row; then each other paid feature.
    row('Every puzzle type, answer keys and PDF export', 'Yes', 'Yes');
    // The two numeric limits above already show BULK_EXPORT and LARGE_WORD_LIST.
    const shownAsNumbers = new Set([FEATURE.BULK_EXPORT, FEATURE.LARGE_WORD_LIST]);
    for (const feat of featureComparison()) {
        if (feat.minTier === TIER.FREE || shownAsNumbers.has(feat.key)) continue;
        row(sentenceCase(feat.label), 'No', 'Yes', 'pd-row-paid');
    }

    const saving = document.getElementById('pd-saving');
    const s = yearlySaving();
    if (saving) saving.textContent = s > 0 ? `Yearly costs A$${s} less than paying monthly.` : '';

    _renderPlanAction(tier);
}

function _renderPlanAction(tier) {
    const host = document.getElementById('pd-plan-action');
    if (!host) return;
    host.replaceChildren();
    const note = document.getElementById('pd-plan-note');
    if (note) note.textContent = '';
    if (tier === TIER.PRO) {
        const btn = _el('button', 'btn-sec pd-action', 'Manage billing');
        btn.type = 'button';
        btn.addEventListener('click', () => _handlers.manageBilling?.(btn));
        host.append(btn);
        if (note) note.textContent = 'Change your plan or card, or cancel, in the billing portal.';
        return;
    }
    if (tier !== TIER.FREE) return;
    const opt = proPlanOptions().find(o => o.interval === _interval);
    const btn = _el('button', 'btn-main pd-action',
        opt?.configured ? `Upgrade to Pro, ${opt.priceLabel} ${opt.period}` : 'Upgrade to Pro');
    btn.type = 'button';
    if (!opt?.configured) {
        btn.disabled = true;
        if (note) note.textContent = "Pro can't be bought yet. Everything on the Free plan works now.";
    } else {
        btn.addEventListener('click', () => _handlers.upgrade?.(btn, _interval));
    }
    host.append(btn);
}

/** Switch the plan table between monthly and yearly prices. */
export function setPlanInterval(interval) {
    if (!PRICING[TIER.PRO].plans[interval]) return;
    _interval = interval;
    document.querySelectorAll('[name="pd-interval"]').forEach(r => { r.checked = r.value === interval; });
    _renderPlans(_lastTier);
}

// ---- Public -------------------------------------------------------------

/**
 * Redraw the pill, the meter and (if open) the dialog.
 * @param {string} tier
 * @param {ReturnType<import('../payments/usage.js').usageView>} view
 */
export function renderPlanUI(tier, view) {
    _lastTier = tier;
    _lastView = view;
    _renderPill(tier);
    _renderDock(view);
    const dlg = document.getElementById('plan-dialog');
    if (dlg?.open) _renderDialog();
}

function _renderDialog() {
    if (!_lastView) return;
    _renderLead(_lastTier, _lastView);
    _renderUsage(_lastView);
    _renderPlans(_lastTier);
}

/** Open the "Plan and usage" dialog. */
export function openPlanDialog() {
    const dlg = document.getElementById('plan-dialog');
    if (!dlg) return;
    _renderDialog();
    if (!dlg.open) dlg.showModal();
}

export function closePlanDialog() {
    document.getElementById('plan-dialog')?.close();
}

/** Close on a click on the backdrop (outside the dialog box). */
export function bindPlanDialog() {
    const dlg = document.getElementById('plan-dialog');
    if (!dlg || dlg.dataset.bound) return;
    dlg.dataset.bound = '1';
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
}
