// =============================================================
// payments/plans.js — What the Pro upgrade card offers, and whether each
// option can be bought yet.
//
// Pure functions (no DOM, no fetch) so they can be unit-tested. The prices and
// labels come from PRICING in config.js; whether a price can be bought comes
// from STRIPE_CONFIG (worker URL plus a Stripe Price ID per interval).
// =============================================================
import { PRICING, STRIPE_CONFIG, TIER } from './config.js';

// Map a plan interval to the Stripe Price ID key in STRIPE_CONFIG.prices.
const PRICE_KEY = Object.freeze({ monthly: 'proMonthly', yearly: 'proYearly' });

/**
 * True when a plan can be bought right now: the worker is set and that
 * interval has a Stripe Price ID.
 * @param {'monthly'|'yearly'} interval
 * @param {typeof STRIPE_CONFIG} [stripe]
 * @returns {boolean}
 */
export function isPlanConfigured(interval, stripe = STRIPE_CONFIG) {
    const priceId = stripe.prices?.[PRICE_KEY[interval]];
    return !!(stripe.workerUrl && priceId);
}

/**
 * The plan options for the Pro upgrade card, in display order.
 * @param {typeof STRIPE_CONFIG} [stripe]
 * @returns {Array<{interval:string, priceLabel:string, period:string, configured:boolean}>}
 */
export function proPlanOptions(stripe = STRIPE_CONFIG) {
    return Object.values(PRICING[TIER.PRO].plans).map(plan => ({
        interval:   plan.interval,
        priceLabel: plan.priceLabel,
        period:     plan.period,
        configured: isPlanConfigured(plan.interval, stripe),
    }));
}
