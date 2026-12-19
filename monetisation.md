# Puzzle Suite — Monetisation Strategy

_Last updated: 2026-03-17_

---

## Current State

_Updated 2026-12-19: billing moved to the maths-suite pattern._

Puzzle Suite now uses the same billing layer as Maths Suite: a Cloudflare Worker
(`stripe-worker/`) as the only server, Stripe Checkout and the Customer Portal,
and a weekly and monthly **copy allowance** the worker enforces. The tiers,
limits and prices live in `payments/config.js`; see `STRIPE_INTEGRATION.md`.
The Express licence-key server in `server/` is no longer used.

| | Free | Pro |
|---|---|---|
| Price | A$0 | A$5 a month or A$39 a year (test mode only) |
| Copies a week / a month | 5 / 15 | 60 / 200 |
| Copies in one export | 3 | 25 |
| Words in one puzzle set | 30 | 50 |
| Premium fonts (Classic, Playful) | No | Yes |
| Every puzzle type, answer keys, PDF export, BYOK AI | Yes | Yes |

A "copy" is one unique puzzle set in an export. Until the worker is deployed,
exports are counted in the browser only, shown on the meter and never enforced.
School and Lifetime plans from the earlier design are not offered; the worker
sells Pro only. Managed AI credits remain the main planned Pro differentiator.

---

## Guiding Principles

1. **Free tier stays genuinely useful.** The core puzzle generation (notes, word search, crossword, scramble, PDF export) should remain free. Paywalling fundamentals alienates educators who are the core audience.
2. **AI is the natural upgrade trigger.** It's the most novel feature, requires real cost (tokens), and users understand paying for "AI credits."
3. **Friction, not locks.** Paid tiers reduce friction (no setup, more generous limits) rather than locking out essential functionality.
4. **Privacy-preserving by design.** The BYOK architecture already signals that we take privacy seriously. Managed AI must uphold this — no storing puzzle content beyond request processing.

---

## Proposed Tiers

### Free — *always free*
Everything currently available:
- All 5 puzzle types + PDF export
- Up to 30 words per set
- Bulk export up to 3 unique sets
- AI word generation via **BYOK** (user manages their own API key)
- Local save/load (.json config files)
- All fonts, paper sizes, watermark

### Pro — *$5/month or $45/year* ✅ billing live
Targets individual teachers and tutors:
- Bulk export up to **25 unique sets** (vs. 3 on Free) ✅
- Up to **50 words** per set (vs. 30) ✅
- **Managed AI credits** — ~500 AI generations/month, no API key needed *(planned)*
- **Choice of AI quality tier** — Fast or Premium *(planned)*
- **Cloud save** — puzzles sync across devices *(planned)*
- Priority support

### School — *$49/month per school (unlimited teachers)* ✅ billing live
Targets department heads and school IT purchasers:
- Everything in Pro ✅
- **2,500 AI generations/month** pooled across all teachers *(planned)*
- **Admin dashboard** — usage per teacher, billing in one place *(planned; server admin panel is internal-only today)*
- **Custom branding** — school logo as watermark default, custom title templates *(planned)*
- **Roster import** — CSV upload to auto-generate differentiated sets per student name *(planned)*
- LMS export helpers (Google Classroom, Canvas-ready PDF naming) *(planned)*
- Dedicated support SLA

---

## AI Feature — Monetisation Detail

### Why BYOK is the right free-tier model
- Zero cost to us; advanced users (those comfortable with API keys) get full power free
- Positions us as trustworthy: "your key, your data"
- Five provider choices (Gemini, Groq, OpenAI, Anthropic, OpenRouter) including free-tier providers, so even BYOK users can use AI at no cost to themselves

### Managed AI (Pro/School) implementation approach
- Proxy server (Cloudflare Worker or Vercel Edge Function) holds our provider API keys
- Strips and discards request content after forwarding — no logging of puzzle topics or words
- Credit accounting: deduct 1 credit per generation request (regardless of word count), reset monthly
- Provider mix: route to cheapest capable model by default; Premium toggle routes to GPT-4o or Claude Sonnet and costs 2 credits per generation

### Positioning in the UI
- AI modal shows a **"Use My Key"** tab and a **"Use Puzzle Suite AI"** tab side-by-side
- "Use Puzzle Suite AI" tab shows remaining monthly credits for logged-in Pro users
- Free users on the managed tab see a credit counter of 0 with a clear "Upgrade to Pro" CTA — not a hard error
- BYOK tab remains fully functional for all users regardless of tier

---

## Additional Revenue Vectors

### One-time purchases (no subscription needed)
| Item | Price | Notes |
|------|-------|-------|
| Extra AI credit pack (250 generations) | $3 | Top-up for Pro users who need more in a month |
| Lifetime Pro for individuals | $99 | Appeals to teachers who distrust subscriptions; ~2-year payback |

### Marketplace (future, post-PMF)
- Teachers upload and sell curated word sets (topic + clues) — e.g. "AP Biology Unit 3," "SAT Vocab 500"
- Platform takes 30%; seller keeps 70%
- Low marginal cost to us; generates organic word-of-mouth from seller-teachers

### Affiliate / partnership
- Each BYOK provider link is already present in the UI (`aistudio.google.com`, `console.groq.com`, etc.)
- Apply to affiliate/referral programs where offered (OpenRouter has one)
- Low effort, low yield, but non-zero

---

## Growth Model

```
Free (BYOK AI)  →  hits generation limit or API key friction
        ↓
    Pro ($5/mo) — individual teacher, frictionless AI
        ↓
    School ($49/mo) — department buys in, admin wants visibility
        ↓
    Marketplace — power users monetise their own content
```

Key conversion bets:
- The BYOK flow creates friction that Pro directly resolves → natural upgrade moment
- Bulk export cap (3 on Free vs. 25 on Pro) catches teachers generating end-of-unit sets
- Cloud save catches the "I made this on my laptop, now I'm at school" moment

---

## What to Build First

Ranked by effort-to-revenue ratio (✅ = done):

1. ✅ ~~**Auth layer**~~ — **License key system** (no accounts needed; user pays → key emailed → entered in app)
2. ✅ ~~**Stripe integration**~~ — Checkout sessions, all four plan types, webhook processing, license CRUD
3. ✅ ~~**Admin dashboard**~~ — `server/admin.html` with stats, license management, resend email, plan changes
4. **Managed AI proxy** (Cloudflare Worker + credit accounting) — directly unlocks the main Pro differentiator; BYOK still required until this is built
5. **Usage dashboard in UI** — credit counter, upgrade prompts, account/billing page
6. **Cloud save** (Supabase or R2 + signed URLs) — Pro differentiator, high retention value
7. **School-specific features** — roster import, LMS export, custom branding

Items 1–3 fully enable the Free → Pro/School/Lifetime conversion funnel. Item 4 is the highest-value remaining work.

---

## Pricing Rationale

- $5/month is below the "think twice" threshold for individual educators spending personal money
- $45/year (= $3.75/mo effective) incentivises annual commits and reduces churn
- $49/month/school is well below what a single teacher subscription would cost at scale (most schools have 5–50 teachers), making the per-teacher cost $1–10/month — easy to justify to a department head
- Managed AI cost at scale: ~500 generations × avg 0.5¢/generation = ~$2.50 COGS per Pro user per month, leaving comfortable margin at $5
