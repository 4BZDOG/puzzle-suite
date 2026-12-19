// =============================================================
// payments/config.js — Tiers, feature entitlements, quotas and billing config
//
// WHAT IS PAID IS DECIDED IN ONE PLACE: FEATURE_MIN_TIER below. Each feature
// names the lowest tier that unlocks it. Moving a feature between Free and Pro
// is a one-line edit here. hasFeature(), the greyed controls and the plan list
// all read from this map, so no other file needs to change.
//
// Ported from maths-suite (payments/config.js) so the two apps share one
// billing shape: same tiers, same worker, same copy allowance. See
// STRIPE_INTEGRATION.md for the architecture and stripe-worker/README.md to
// deploy. Billing state is issued by the Cloudflare Worker; the browser only
// caches it.
// =============================================================

// ---- Tier identifiers ----------------------------------------
export const TIER = Object.freeze({
    FREE:  'free',
    PRO:   'pro',
    ADMIN: 'admin', // internal/testing — all features, no limits
});

// A higher rank includes everything a lower rank includes. Admin sits on top.
export const TIER_RANK = Object.freeze({
    [TIER.FREE]:  0,
    [TIER.PRO]:   1,
    [TIER.ADMIN]: 2,
});

// ---- Admin unlock --------------------------------------------
// The owner unlocks Admin locally by typing a secret (Ctrl/Cmd+Shift+A in the
// app, or ?admin=<secret> in the URL). Only the SHA-256 of the trimmed,
// upper-cased secret is in this public bundle, so reading the source reveals
// nothing usable. It is the same secret that unlocked Admin in the old licence
// box. A convenience gate for testing, not a security boundary: every tier
// check runs in the browser, and the worker never trusts the client's tier.
export const ADMIN_KEY_HASH = '0e73359c26c51235ba11711a1dedf63722238932c8e36069ea03fdc9edc17e7a';

// ---- Feature keys --------------------------------------------
// Add new feature keys here as the product grows. Each one also needs an entry
// in FEATURE_MIN_TIER and FEATURE_META (the tests fail if either is missing).
export const FEATURE = Object.freeze({
    // PDF / Export
    BULK_EXPORT:     'bulk_export',      // more copies in one export (Pro: 25, Free: 3)
    PREMIUM_FONTS:   'premium_fonts',    // Classic (Lora) and Playful (Comic Neue) fonts

    // Words
    LARGE_WORD_LIST: 'large_word_list',  // more words in one puzzle set (Pro: 50, Free: 30)
    AI_GENERATION:   'ai_generation',    // AI word lists with your own API key
    IMPORT_WORDS:    'import_words',     // bulk import and drag-and-drop word lists

    // Config
    EXPORT_CONFIG:   'export_config',    // save and load JSON configuration files
});

// ---- Entitlements: the lowest tier that unlocks each feature --
// THE ONLY PLACE a feature's price point is set. Admin always has everything.
// The core puzzles, PDF export and BYOK AI stay free (monetisation.md: friction,
// not locks); Pro lifts the limits a busy teacher reaches first.
export const FEATURE_MIN_TIER = Object.freeze({
    [FEATURE.AI_GENERATION]:   TIER.FREE,
    [FEATURE.IMPORT_WORDS]:    TIER.FREE,
    [FEATURE.EXPORT_CONFIG]:   TIER.FREE,
    [FEATURE.BULK_EXPORT]:     TIER.PRO,
    [FEATURE.LARGE_WORD_LIST]: TIER.PRO,
    [FEATURE.PREMIUM_FONTS]:   TIER.PRO,
});

/**
 * Derive tier → Set-of-features from a feature → minimum-tier map.
 * Pure, so tests can check what a change to the map would do.
 * @param {Object<string,string>} minTierByFeature
 * @returns {Readonly<Object<string,Set<string>>>}
 */
export function buildTierFeatures(minTierByFeature) {
    const out = {};
    for (const tier of Object.values(TIER)) {
        out[tier] = new Set(
            Object.entries(minTierByFeature)
                .filter(([, minTier]) => TIER_RANK[tier] >= TIER_RANK[minTier])
                .map(([key]) => key)
        );
    }
    return Object.freeze(out);
}

// ---- Tier → feature map (derived; do not edit by hand) -------
export const TIER_FEATURES = buildTierFeatures(FEATURE_MIN_TIER);

// ---- Per-export limits -----------------------------------------
// words:  the most words in one puzzle set.
// copies: the most unique copies one export may hold.
// A tier gets the Pro numbers when it has the matching feature (LARGE_WORD_LIST
// for words, BULK_EXPORT for copies), so a feature override moves both
// together. Admin always gets its own, larger, numbers.
export const EXPORT_LIMITS = Object.freeze({
    [TIER.FREE]:  Object.freeze({ words: 30,  copies: 3   }),
    [TIER.PRO]:   Object.freeze({ words: 50,  copies: 25  }),
    [TIER.ADMIN]: Object.freeze({ words: 200, copies: 100 }),
});

// ---- Copy allowances: the most copies each tier may export --------
// A "copy" is one unique puzzle set in an export (every page type you picked,
// for one shuffle of the words). A tier may export at most `week` copies in a
// calendar week and at most `month` in a calendar month. Weeks start on Monday
// and months on the 1st, both in Australia/Sydney time. `null` = no cap.
//
// Free covers a weekly vocabulary packet for a class or two; Pro covers a
// teacher who makes differentiated or per-class sets every week. Same Pro
// numbers as maths-suite, so a bundle later reads the same.
//
// Enforced on the server: stripe-worker imports this table for POST
// /api/copies/reserve, so change a number here and redeploy the worker. The
// browser only shows the numbers.
export const COPY_ALLOWANCE = Object.freeze({
    [TIER.FREE]:  Object.freeze({ week: 5,  month: 15  }),
    [TIER.PRO]:   Object.freeze({ week: 60, month: 200 }),
    [TIER.ADMIN]: null,
});

// ---- Worked-answer copies --------------------------------------
// Kept from maths-suite so the worker stays the same file in both repos.
// Puzzle Suite has no worked answers, so every export reserves worked = 0
// and these stay uncapped.
export const WORKED_ALLOWANCE = Object.freeze({
    [TIER.FREE]:  null,
    [TIER.PRO]:   null,
    [TIER.ADMIN]: null,
});

// ---- Hard per-request cap ----------------------------------------
// BULK_EXPORT_MAX is the most copies one export may ever hold, for ALL tiers
// (the admin per-export limit). It guards browser memory and is what the
// worker accepts in one reservation; the allowances above are the real limit.
export const FREE_LIMITS = Object.freeze({
    BULK_EXPORT_MAX: EXPORT_LIMITS[TIER.ADMIN].copies,
});

// ---- Pro pricing (display, AUD) ------------------------------
// The labels below are what the app shows. The Stripe Price IDs in
// STRIPE_CONFIG.prices must charge the same amounts in AUD. A$5 a month and
// A$39 a year (35% off twelve months): below maths-suite's A$8 / A$49 because
// the tool is narrower, and low enough that a teacher pays from their own
// pocket. The amounts are a first proposal for David to confirm.
export const PRICING = Object.freeze({
    [TIER.PRO]: {
        label:       'Pro',
        currency:    'AUD',
        // Populated dynamically via initiateCheckout(); not a static href.
        checkoutUrl: null,
        plans: Object.freeze({
            monthly: Object.freeze({ interval: 'monthly', amount: 5,  priceLabel: 'A$5',  period: 'a month' }),
            yearly:  Object.freeze({ interval: 'yearly',  amount: 39, priceLabel: 'A$39', period: 'a year'  }),
        }),
    },
});

// ---- Stripe configuration -----------------------------------
// NEVER commit secret keys here — only the publishable key, worker URL and
// Price IDs (none of which are secret).
//
// To deploy the Cloudflare Worker see stripe-worker/README.md:
//   cd stripe-worker && npm install && wrangler deploy
// then set its secrets with `wrangler secret put …`.
export const STRIPE_CONFIG = Object.freeze({
    // REPLACE: your Stripe publishable key (pk_test_… for now)
    publishableKey: '',

    // REPLACE: your deployed Cloudflare Worker URL
    // e.g. 'https://puzzle-suite-payments.YOUR-SUBDOMAIN.workers.dev'
    // While empty, the app makes no payment calls: the plan dialog says
    // payments are coming soon and copies are counted in this browser only.
    workerUrl: '',

    // Stripe Price IDs (not secret). These are the TEST-MODE prices of the
    // "Puzzle Suite Pro" product (A$5 a month, A$39 a year, AUD), lookup keys
    // puzzle_suite_pro_monthly / puzzle_suite_pro_yearly, on the same Stripe
    // sandbox as Maths Suite Pro. The worker's PRICE_PRO_MONTHLY /
    // PRICE_PRO_YEARLY secrets must hold the same ids. Going live needs the
    // live-mode ids here and in the worker.
    prices: {
        proMonthly: 'price_1UoKezFpZDq83bkBzkREciEQ',
        proYearly:  'price_1UoKf0FpZDq83bkBib2EySTP',
    },
});

// ---- Feature metadata (labels + categories for UI rendering) -----
export const FEATURE_CATEGORIES = Object.freeze(['PDF / Export', 'Words', 'Config']);

export const FEATURE_META = Object.freeze({
    [FEATURE.BULK_EXPORT]:     { label: 'More copies per export', desc: 'Up to 25 unique copies in one PDF (Free: 3)',       category: 'PDF / Export' },
    [FEATURE.PREMIUM_FONTS]:   { label: 'Premium fonts',          desc: 'Classic and Playful fonts in your PDFs',            category: 'PDF / Export' },
    [FEATURE.LARGE_WORD_LIST]: { label: 'Longer word lists',      desc: 'Up to 50 words in one puzzle set (Free: 30)',       category: 'Words'        },
    [FEATURE.AI_GENERATION]:   { label: 'AI word lists',          desc: 'Make word lists with AI using your own API key',    category: 'Words'        },
    [FEATURE.IMPORT_WORDS]:    { label: 'Import words',           desc: 'Paste or drop a whole word list at once',           category: 'Words'        },
    [FEATURE.EXPORT_CONFIG]:   { label: 'Save and load',          desc: 'Save your puzzle settings to a file and reopen it', category: 'Config'       },
});

// ---- Named groups (predefined feature bundles) ---------------
// free / pro / admin reference the TIER_FEATURES Sets directly so they stay in
// sync automatically when tier definitions change.
export const GROUPS = Object.freeze({
    free: {
        label: 'Free',
        description: 'Standard free-tier experience',
        features: TIER_FEATURES[TIER.FREE],
    },
    pro: {
        label: 'Pro',
        description: 'Standard Pro subscription',
        features: TIER_FEATURES[TIER.PRO],
    },
    admin: {
        label: 'Admin (All)',
        description: 'Every feature enabled — internal testing only',
        features: TIER_FEATURES[TIER.ADMIN],
    },
});
