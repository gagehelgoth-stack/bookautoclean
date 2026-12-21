// Payments TO Book Auto Clean: the $3/month listing and the one-time website fee.
// Card details are entered on Stripe's own page; this server never sees or stores them.
// Customer-to-detailer payments are NOT handled here (those go straight to the detailer).
const express = require('express');
const router = express.Router();
const { Detailer, Site } = require('../models');
const { builderPrices, listingCents, priceFor } = require('../services/pricing');
const { isPaid, isPausedAt, isLive, addMonths } = require('../services/liveBilling');
const { protect, authorize } = require('../middleware/auth');

let stripeClient = null;
function getStripe() {
    if (stripeClient) return stripeClient;
    if (!process.env.STRIPE_SECRET_KEY) {
        const err = new Error('Payments are not set up yet');
        err.status = 503;
        throw err;
    }
    stripeClient = require('stripe')(process.env.STRIPE_SECRET_KEY);
    return stripeClient;
}

const siteUrl = () => (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');

const MAX_PAUSE_MONTHS = () => Math.min(Math.max(parseInt(process.env.MAX_PAUSE_MONTHS, 10) || 3, 1), 12);
const isListingActive = isPaid;
const periodEndOf = sub => sub.current_period_end || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end);

async function myDetailer(req) {
    return Detailer.findOne({ userId: req.user._id });
}

function handle(fn) {
    return async (req, res) => {
        try { await fn(req, res); } catch (error) {
            if (error.status === 503) return res.status(503).json({ success: false, error: error.message });
            console.error('Billing error:', error.message);
            res.status(500).json({ success: false, error: 'Something went wrong with billing. Please try again.' });
        }
    };
}

// ---------- webhook (called by Stripe, verified by signature) ----------

async function applySubscription(sub) {
    const detailerId = sub.metadata && sub.metadata.detailerId;
    const find = detailerId ? { _id: detailerId } : { 'billing.subscriptionId': sub.id };
    const periodEnd = periodEndOf(sub);
    await Detailer.updateOne(find, {
        $set: {
            'billing.subscriptionId': sub.id,
            'billing.stripeCustomerId': typeof sub.customer === 'string' ? sub.customer : sub.customer && sub.customer.id,
            'billing.subscriptionStatus': sub.status,
            'billing.cancelAtPeriodEnd': !!sub.cancel_at_period_end,
            ...(periodEnd && { 'billing.currentPeriodEnd': new Date(periodEnd * 1000) })
        }
    });
    const pc = sub.pause_collection;
    if (pc && pc.resumes_at) {
        // Stripe resumes one day before the month boundary we show; keep our dates in step with it
        await Detailer.updateOne(find, { $set: { 'billing.pauseResumesAt': new Date((pc.resumes_at + 86400) * 1000) } });
        if (periodEnd) await Detailer.updateOne({ ...find, 'billing.pauseStartsAt': null }, { $set: { 'billing.pauseStartsAt': new Date(periodEnd * 1000) } });
    } else if (!pc) {
        // Only clear a pause that has run its course, so a late event cannot cancel a pause that was just set
        await Detailer.updateOne({ ...find, 'billing.pauseResumesAt': { $lte: new Date() } }, { $unset: { 'billing.pauseStartsAt': 1, 'billing.pauseResumesAt': 1 } });
    }
}

async function webhook(req, res) {
    let event;
    try {
        const secret = process.env.STRIPE_WEBHOOK_SECRET;
        if (!secret) return res.status(503).send('Webhook not configured');
        event = getStripe().webhooks.constructEvent(req.body, req.headers['stripe-signature'], secret);
    } catch (err) {
        return res.status(400).send('Invalid signature');
    }

    try {
        const obj = event.data.object;
        if (event.type === 'checkout.session.completed') {
            const kind = obj.metadata && obj.metadata.kind;
            const detailerId = obj.metadata && obj.metadata.detailerId;
            const paid = obj.payment_status === 'paid' || obj.payment_status === 'no_payment_required';
            if (detailerId && paid) {
                const set = { 'billing.stripeCustomerId': obj.customer };
                if (kind === 'builder') {
                    set['billing.builderPaidAt'] = new Date();
                    const total = parseInt(obj.metadata.totalCents, 10);
                    if (Number.isFinite(total) && total > 0) set['billing.builderPaidCents'] = total;
                }
                if (kind === 'listing') { set['billing.subscriptionId'] = obj.subscription; set['billing.subscriptionStatus'] = 'active'; }
                await Detailer.updateOne({ _id: detailerId }, { $set: set });
            }
        } else if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
            await applySubscription(obj);
        } else if (event.type === 'customer.subscription.deleted') {
            await applySubscription({ ...obj, status: 'canceled' });
            // A site is only visible while the listing is paid; leave it saved so they can resubscribe.
        }
        res.json({ received: true });
    } catch (error) {
        console.error('Webhook handling error:', error.message);
        res.status(500).send('Webhook error'); // Stripe will retry
    }
}

// ---------- signed-in detailer ----------

router.use(protect, authorize('detailer'));

// @route   GET /api/billing/status
router.get('/status', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d) return res.status(404).json({ success: false, error: 'Create your business listing first' });
    const b = d.billing || {};
    const site = await Site.findOne({ detailer: d._id }).select('template');
    const template = site ? site.template : 'essential';
    const paid = b.builderPaidCents || 0;
    res.json({
        success: true,
        data: {
            listingActive: isListingActive(b),
            listingLive: isLive(b),
            paused: isPausedAt(b),
            pauseScheduled: !!b.pauseStartsAt && new Date(b.pauseStartsAt) > new Date(),
            pauseStartsAt: b.pauseStartsAt,
            pauseResumesAt: b.pauseResumesAt,
            maxPauseMonths: MAX_PAUSE_MONTHS(),
            comped: !!b.comped,
            subscriptionStatus: b.subscriptionStatus || 'none',
            currentPeriodEnd: b.currentPeriodEnd,
            cancelAtPeriodEnd: !!b.cancelAtPeriodEnd,
            builderPaid: b.comped === true || paid >= priceFor(template),
            builderPaidCents: paid,
            builderTemplate: template,
            builderDueCents: b.comped ? 0 : Math.max(priceFor(template) - paid, 0),
            builderPrices: builderPrices(),
            listingStatus: d.status,
            siteSlug: d.siteSlug,
            paymentsConfigured: !!process.env.STRIPE_SECRET_KEY,
            listingPriceCents: listingCents()
        }
    });
}));

// @route   POST /api/billing/listing-checkout
// @desc    Start the $3/month listing. Returns a Stripe Checkout URL.
router.post('/listing-checkout', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d) return res.status(404).json({ success: false, error: 'Create your business listing first' });
    if (d.status === 'suspended') return res.status(403).json({ success: false, error: 'Your listing is suspended. Contact Book Auto Clean.' });
    if (isListingActive(d.billing)) return res.status(409).json({ success: false, error: 'Your listing is already active' });

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        line_items: [{
            quantity: 1,
            price_data: {
                currency: 'usd', unit_amount: listingCents(), recurring: { interval: 'month' },
                product_data: { name: 'Book Auto Clean listing', description: 'Monthly listing on Book Auto Clean. Cancel anytime.' }
            }
        }],
        ...(d.billing && d.billing.stripeCustomerId ? { customer: d.billing.stripeCustomerId } : { customer_email: req.user.email }),
        client_reference_id: String(d._id),
        metadata: { detailerId: String(d._id), kind: 'listing' },
        subscription_data: { metadata: { detailerId: String(d._id) } },
        success_url: `${siteUrl()}/dashboard.html?billing=listing-success`,
        cancel_url: `${siteUrl()}/dashboard.html?billing=cancelled`
    });
    res.json({ success: true, url: session.url });
}));

// @route   POST /api/billing/builder-checkout
// @desc    Pay for the website. The price depends on the chosen template; if you already paid for a
//          cheaper one you pay only the difference. Returns a Stripe Checkout URL.
router.post('/builder-checkout', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d) return res.status(404).json({ success: false, error: 'Create your business listing first' });
    if (d.status === 'suspended') return res.status(403).json({ success: false, error: 'Your listing is suspended. Contact Book Auto Clean.' });
    if (d.billing && d.billing.comped) return res.status(409).json({ success: false, error: 'Your website is already unlocked' });
    const site = await Site.findOne({ detailer: d._id }).select('template');
    if (!site) return res.status(400).json({ success: false, error: 'Build and save your website first' });

    const total = priceFor(site.template);
    const paid = (d.billing && d.billing.builderPaidCents) || 0;
    const due = total - paid;
    if (due <= 0) return res.status(409).json({ success: false, error: 'Your website is already unlocked' });
    const names = { essential: 'Essential', pro: 'Pro', luxury: 'Luxury' };

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{
            quantity: 1,
            price_data: {
                currency: 'usd', unit_amount: due,
                product_data: {
                    name: `Book Auto Clean website: ${names[site.template] || 'Essential'} template`,
                    description: paid > 0 ? 'Upgrade to a higher template (difference only).' : 'One-time fee to publish your own website.'
                }
            }
        }],
        ...(d.billing && d.billing.stripeCustomerId ? { customer: d.billing.stripeCustomerId } : { customer_email: req.user.email }),
        invoice_creation: { enabled: true },
        payment_intent_data: { receipt_email: req.user.email },
        client_reference_id: String(d._id),
        metadata: { detailerId: String(d._id), kind: 'builder', totalCents: String(total), template: site.template },
        success_url: `${siteUrl()}/dashboard.html?billing=builder-success`,
        cancel_url: `${siteUrl()}/dashboard.html?billing=cancelled`
    });
    res.json({ success: true, url: session.url });
}));

// ----- manage the monthly listing: pause, resume, cancel -----
// Rules: every month is paid at the start. Pausing or cancelling never refunds a month that has begun;
// it takes effect when the paid month ends.

async function subscriptionFor(d) {
    if (!d.billing || !d.billing.subscriptionId || d.billing.comped) return null;
    return getStripe().subscriptions.retrieve(d.billing.subscriptionId);
}
const nope = (res, code, error) => res.status(code).json({ success: false, error });

// @route   POST /api/billing/pause   { months: 1..MAX }
router.post('/pause', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d) return nope(res, 404, 'Create your business listing first');
    const months = Number(req.body && req.body.months);
    if (!Number.isInteger(months) || months < 1 || months > MAX_PAUSE_MONTHS()) return nope(res, 400, `You can pause for 1 to ${MAX_PAUSE_MONTHS()} months.`);
    const sub = await subscriptionFor(d);
    if (!sub || sub.status !== 'active') return nope(res, 409, 'You can only pause an active, paid listing.');
    if (sub.cancel_at_period_end) return nope(res, 409, 'Your listing is set to cancel. Keep your listing first if you want to pause instead.');
    if (sub.pause_collection) return nope(res, 409, 'Your listing is already paused or has a pause scheduled.');

    const periodEnd = periodEndOf(sub);
    if (!periodEnd) return nope(res, 409, 'Could not find your billing date. Please try again soon.');
    const startsAt = new Date(periodEnd * 1000);                 // the month already paid for stays live until here
    const resumesAt = addMonths(startsAt, months);                // billing restarts on this date
    await getStripe().subscriptions.update(sub.id, {
        // Invoices made while paused are voided, so nothing is charged. Resume one day early so the invoice
        // on the resume date is collected.
        pause_collection: { behavior: 'void', resumes_at: Math.floor(resumesAt.getTime() / 1000) - 86400 }
    });
    await Detailer.updateOne({ _id: d._id }, { $set: { 'billing.pauseStartsAt': startsAt, 'billing.pauseResumesAt': resumesAt } });
    res.json({ success: true, data: { pauseStartsAt: startsAt, pauseResumesAt: resumesAt } });
}));

// @route   POST /api/billing/resume
// @desc    Cancel a pause that has not started yet, or end a pause early (charged today, new month starts today)
router.post('/resume', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d) return nope(res, 404, 'Create your business listing first');
    const sub = await subscriptionFor(d);
    if (!sub || !sub.pause_collection) return nope(res, 409, 'Your listing is not paused.');
    const pausedNow = isPausedAt(d.billing);
    await getStripe().subscriptions.update(sub.id, pausedNow
        ? { pause_collection: '', billing_cycle_anchor: 'now', proration_behavior: 'none' } // charges one full month now
        : { pause_collection: '' });
    await Detailer.updateOne({ _id: d._id }, { $unset: { 'billing.pauseStartsAt': 1, 'billing.pauseResumesAt': 1 } });
    res.json({ success: true, resumedNow: pausedNow });
}));

// @route   POST /api/billing/cancel
// @desc    Cancel at the end of the month already paid for (right away if currently paused)
router.post('/cancel', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d) return nope(res, 404, 'Create your business listing first');
    const sub = await subscriptionFor(d);
    if (!sub || !['active', 'past_due', 'trialing'].includes(sub.status)) return nope(res, 409, 'You do not have an active listing to cancel.');
    if (isPausedAt(d.billing)) {
        await getStripe().subscriptions.cancel(sub.id);
        await Detailer.updateOne({ _id: d._id }, { $set: { 'billing.subscriptionStatus': 'canceled', 'billing.cancelAtPeriodEnd': false }, $unset: { 'billing.pauseStartsAt': 1, 'billing.pauseResumesAt': 1 } });
        return res.json({ success: true, endedNow: true });
    }
    await getStripe().subscriptions.update(sub.id, { cancel_at_period_end: true, ...(sub.pause_collection ? { pause_collection: '' } : {}) });
    await Detailer.updateOne({ _id: d._id }, { $set: { 'billing.cancelAtPeriodEnd': true }, $unset: { 'billing.pauseStartsAt': 1, 'billing.pauseResumesAt': 1 } });
    res.json({ success: true, endsAt: periodEndOf(sub) ? new Date(periodEndOf(sub) * 1000) : null });
}));

// @route   POST /api/billing/undo-cancel
router.post('/undo-cancel', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d) return nope(res, 404, 'Create your business listing first');
    const sub = await subscriptionFor(d);
    if (!sub || !sub.cancel_at_period_end || sub.status === 'canceled') return nope(res, 409, 'Your listing is not set to cancel.');
    await getStripe().subscriptions.update(sub.id, { cancel_at_period_end: false });
    await Detailer.updateOne({ _id: d._id }, { $set: { 'billing.cancelAtPeriodEnd': false } });
    res.json({ success: true });
}));

// Stripe's page for updating the card, email and address, and downloading receipts.
// Cancelling and pausing are done in the dashboard so the rules above always apply.
let portalConfigId = process.env.STRIPE_PORTAL_CONFIG_ID || null;
async function portalConfig(stripe) {
    if (portalConfigId) return portalConfigId;
    try {
        const c = await stripe.billingPortal.configurations.create({
            business_profile: { headline: 'Book Auto Clean billing' },
            features: {
                payment_method_update: { enabled: true },
                invoice_history: { enabled: true },
                customer_update: { enabled: true, allowed_updates: ['email', 'name', 'address'] },
                subscription_cancel: { enabled: false },
                subscription_update: { enabled: false }
            }
        });
        portalConfigId = c.id;
    } catch (e) { console.error('Portal configuration failed:', e.message); }
    return portalConfigId;
}

// @route   POST /api/billing/portal
router.post('/portal', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d || !d.billing || !d.billing.stripeCustomerId) {
        return res.status(400).json({ success: false, error: 'No billing account yet' });
    }
    const stripe = getStripe();
    const configuration = await portalConfig(stripe);
    const session = await stripe.billingPortal.sessions.create({
        customer: d.billing.stripeCustomerId,
        ...(configuration && { configuration }),
        return_url: `${siteUrl()}/dashboard.html`
    });
    res.json({ success: true, url: session.url });
}));

module.exports = router;
module.exports.webhook = webhook;
module.exports._setStripe = c => { stripeClient = c; portalConfigId = null; };
module.exports.isListingActive = isListingActive;
