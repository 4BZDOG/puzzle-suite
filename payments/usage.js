// =============================================================
// payments/usage.js — Copy usage for the plan dashboard and the usage meter
//
// Pure (no DOM, no network) so the tests can check exactly what a teacher sees.
//
// Where the numbers come from:
//   - the worker's GET /api/copies (getCopyStatus() in payments/stripe.js) once the
//     payment server is deployed: the account's real count, the one that is enforced;
//   - otherwise a tally kept in this browser (recordLocalExport()), so the meter
//     still shows what has been exported this week and month. It is never enforced.
//
// The Sydney week / month windows match the worker's (stripe-worker/index.js:
// weekKey, sydneyMonthKey, copyWindowResets); test/usage.test.mjs checks they agree.
// =============================================================
import { TIER, COPY_ALLOWANCE, PRICING } from './config.js';
import { formatResetDate } from './copies.js';

const SYDNEY_TZ     = 'Australia/Sydney';
const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** localStorage key of the in-browser tally. */
export const LOCAL_USAGE_KEY = 'puzzleSuiteUsageV1';

function sydneyDay(d) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: SYDNEY_TZ, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short',
        }).formatToParts(d).map(p => [p.type, p.value])
    );
    return {
        year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
        weekday: WEEKDAY_INDEX[parts.weekday],
    };
}

function _ymd(year, month, day) {
    return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

/** The Sydney Monday that starts the current week, as YYYY-MM-DD. */
export function weekKey(d = new Date()) {
    const { year, month, day, weekday } = sydneyDay(d);
    return _ymd(year, month, day - ((weekday + 6) % 7));
}

/** The current Sydney calendar month, as YYYY-MM. */
export function monthKey(d = new Date()) {
    const { year, month } = sydneyDay(d);
    return _ymd(year, month, 1).slice(0, 7);
}

/** The Sydney date each window restarts: the next Monday and the 1st of next month. */
export function windowResets(d = new Date()) {
    const { year, month, day, weekday } = sydneyDay(d);
    return {
        week:  _ymd(year, month, day + (7 - ((weekday + 6) % 7))),
        month: _ymd(year, month + 1, 1),
    };
}

/** "December" for the current Sydney month. */
export function monthName(d = new Date()) {
    return new Intl.DateTimeFormat('en-AU', { timeZone: SYDNEY_TZ, month: 'long' }).format(d);
}

// ---- In-browser tally ----------------------------------------

/**
 * Read the in-browser tally for the current windows. A tally from an earlier
 * week or month counts as zero.
 * @param {string|null} raw  the stored JSON, or null
 * @param {Date} [now]
 * @returns {{week:number, month:number, workedWeek:number, workedMonth:number}}
 */
export function readLocalUsage(raw, now = new Date()) {
    let t = null;
    try { t = raw ? JSON.parse(raw) : null; } catch { t = null; }
    const wk = weekKey(now), mo = monthKey(now);
    const sameWeek  = t?.week?.key  === wk;
    const sameMonth = t?.month?.key === mo;
    const n = v => (Number.isInteger(v) && v > 0 ? v : 0);
    return {
        week:        sameWeek  ? n(t.week.copies)   : 0,
        month:       sameMonth ? n(t.month.copies)  : 0,
        workedWeek:  sameWeek  ? n(t.week.worked)   : 0,
        workedMonth: sameMonth ? n(t.month.worked)  : 0,
    };
}

/**
 * The tally after an export, as the JSON to store.
 * @param {string|null} raw
 * @param {{copies:number, worked?:number}} exp
 * @param {Date} [now]
 * @returns {string}
 */
export function recordLocalExport(raw, { copies, worked = 0 }, now = new Date()) {
    const cur = readLocalUsage(raw, now);
    const c = Math.max(0, copies | 0), w = Math.max(0, worked | 0);
    return JSON.stringify({
        week:  { key: weekKey(now),  copies: cur.week  + c, worked: cur.workedWeek  + w },
        month: { key: monthKey(now), copies: cur.month + c, worked: cur.workedMonth + w },
    });
}

// ---- What the meter and dashboard show --------------------------

function _window(used, limit, pending, resetsOn) {
    const left   = Math.max(0, limit - used);
    const after  = used + pending;
    const pct    = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
    const pendingPct = limit > 0 ? Math.min(100 - pct, (pending / limit) * 100) : 0;
    return {
        used, limit, left, pending, resetsOn,
        pct, pendingPct,
        leftAfter: Math.max(0, limit - after),
        over:      after > limit,
        full:      used >= limit,
    };
}

/**
 * Everything the usage meter and the plan dashboard show.
 *
 * @param {object} args
 * @param {string} args.tier            current tier
 * @param {object|null} args.status     GET /api/copies body, or null when the worker did not answer
 * @param {{week:number, month:number, workedWeek:number, workedMonth:number}} [args.local]  in-browser tally
 * @param {number} [args.pending]       copies the next export would use
 * @param {Date}   [args.now]
 * @returns {{capped:false, tier:string} | {
 *   capped:true, tier:string, source:'account'|'browser',
 *   month:object, week:object, binding:'week'|'month', worked:{week:number, month:number}}}
 */
export function usageView({ tier, status = null, local = null, pending = 0, now = new Date() }) {
    const allowance = COPY_ALLOWANCE[tier] ?? (tier === TIER.ADMIN ? null : COPY_ALLOWANCE[TIER.FREE]);
    if (!allowance) return { capped: false, tier };

    const fromAccount = !!(status?.used && status?.resetsOn);
    const used = fromAccount
        ? { week: status.used.week, month: status.used.month }
        : { week: local?.week ?? 0, month: local?.month ?? 0 };
    const resets = fromAccount ? status.resetsOn : windowResets(now);
    const worked = fromAccount
        ? { week: status.worked?.used?.week ?? 0, month: status.worked?.used?.month ?? 0 }
        : { week: local?.workedWeek ?? 0, month: local?.workedMonth ?? 0 };
    const p = Math.max(0, pending | 0);

    const month = _window(used.month, allowance.month, p, resets.month);
    const week  = _window(used.week,  allowance.week,  p, resets.week);
    // The meter shows the month. The week speaks instead only when it is the one
    // that stops (or empties with) this export: fewer copies left this week than
    // this month, and the week is full, would go over, or would end at zero.
    const weekStops = week.full || week.over || (p > 0 && week.leftAfter === 0);
    const binding = weekStops && week.left < month.left ? 'week' : 'month';
    return { capped: true, tier, source: fromAccount ? 'account' : 'browser', month, week, binding, worked };
}

/**
 * The sentence under the meter in the sidebar: what this export does to the allowance.
 * @param {ReturnType<typeof usageView>} v
 * @returns {{text:string, tone:'ok'|'warn'|'over'}}
 */
export function meterSentence(v) {
    if (!v.capped) return { text: 'No copy limit on this plan.', tone: 'ok' };
    const w = v[v.binding];
    const span = v.binding === 'week' ? 'this week' : 'this month';
    const resets = formatResetDate(w.resetsOn);
    const copies = n => `${n} ${n === 1 ? 'copy' : 'copies'}`;
    if (w.full && w.pending > 0) {
        return { text: `You have used every copy ${span}. More copies arrive on ${resets}.`, tone: 'over' };
    }
    if (w.over) {
        return { text: `This export needs ${copies(w.pending)}, and ${w.left} ${w.left === 1 ? 'is' : 'are'} left ${span}.`, tone: 'over' };
    }
    if (w.pending > 0) {
        const tone = w.leftAfter === 0 ? 'warn' : 'ok';
        return { text: `This export uses ${copies(w.pending)}, leaving ${w.leftAfter} ${span}.`, tone };
    }
    return { text: `${copies(w.left)} left ${span}. The count restarts on ${resets}.`, tone: w.left === 0 ? 'over' : 'ok' };
}

// ---- Plans for the dashboard ------------------------------------

/**
 * The yearly saving against twelve monthly payments, in whole currency units.
 * @returns {number}  0 when there is none
 */
export function yearlySaving(plans = PRICING[TIER.PRO].plans) {
    const m = plans.monthly?.amount, y = plans.yearly?.amount;
    if (!(m > 0 && y > 0)) return 0;
    return Math.max(0, Math.round(m * 12 - y));
}
