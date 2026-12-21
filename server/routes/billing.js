// Payments TO Book Auto Clean: the $3/month listing and the one-time website fee.
// Card details are entered on Stripe's own page; this server never sees or stores them.
// Customer-to-detailer payments are NOT handled here (those go straight to the detailer).
const express = require('express');
const router = express.Router();
const { Detailer, Site } = require('../models');
const { builderPrices, listingCents, priceFor } = require('../services/pricing');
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

const LIVE_STATUSES = ['active', 'trialing'];
const isListingActive = b => !!b && (b.comped === true || LIVE_STATUSES.includes(b.subscriptionStatus));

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
    const periodEnd = sub.current_period_end || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end);
    await Detailer.updateOne(find, {
        $set: {
            'billing.subscriptionId': sub.id,
            'billing.stripeCustomerId': typeof sub.customer === 'string' ? sub.customer : sub.customer && sub.customer.id,
            'billing.subscriptionStatus': sub.status,
            'billing.cancelAtPeriodEnd': !!sub.cancel_at_period_end,
            ...(periodEnd && { 'billing.currentPeriodEnd': new Date(periodEnd * 1000) })
        }
    });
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

// @route   POST /api/billing/portal
// @desc    Stripe's page to update the card, see receipts or cancel
router.post('/portal', handle(async (req, res) => {
    const d = await myDetailer(req);
    if (!d || !d.billing || !d.billing.stripeCustomerId) {
        return res.status(400).json({ success: false, error: 'No billing account yet' });
    }
    const session = await getStripe().billingPortal.sessions.create({
        customer: d.billing.stripeCustomerId,
        return_url: `${siteUrl()}/dashboard.html`
    });
    res.json({ success: true, url: session.url });
}));

module.exports = router;
module.exports.webhook = webhook;
module.exports._setStripe = c => { stripeClient = c; };
module.exports.isListingActive = isListingActive;
