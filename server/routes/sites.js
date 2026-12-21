const express = require('express');
const router = express.Router();
const publicRouter = express.Router();
const { Site, Detailer, Media } = require('../models');
const { protect, authorize } = require('../middleware/auth');
const { renderSite, TEMPLATES, PAYMENT_LABELS, SOCIAL_LABELS } = require('../services/siteRenderer');
const { sanitizeSite, slugify, slugProblem, PAYMENT_PATTERNS } = require('../services/siteValidation');
const { builderPrices, listingCents, priceFor } = require('../services/pricing');

const plain = d => (d && typeof d.toObject === 'function' ? d.toObject() : d);
const PAID_OR_COMPED = {
    $or: [{ 'billing.comped': true }, { 'billing.subscriptionStatus': { $in: ['active', 'trialing'] } }]
};

// ---------- public: the published website at /s/:slug ----------

publicRouter.get('/:slug', async (req, res) => {
    const notFound = () => res.status(404).type('html').send(
        '<!doctype html><meta charset="utf-8"><title>Page not found</title><body style="font-family:sans-serif;text-align:center;padding:60px"><h1>This page is not available</h1><p><a href="https://bookautoclean.com">Find a detailer on Book Auto Clean</a></p></body>');
    try {
        const slug = String(req.params.slug || '').toLowerCase();
        if (!/^[a-z0-9-]{3,40}$/.test(slug)) return notFound();
        const site = await Site.findOne({ slug, published: true });
        if (!site) return notFound();
        const detailer = await Detailer.findOne({ _id: site.detailer, status: 'approved', $and: [PAID_OR_COMPED] })
            .select('businessName bio location serviceArea services rating');
        if (!detailer) return notFound();
        const base = process.env.SITES_BASE_URL || `${req.protocol}://${req.get('host')}`;
        const html = renderSite(plain(site), plain(detailer), { mediaBase: '', canonical: `${base}/s/${slug}` });
        res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' }).send(html);
    } catch (error) {
        console.error('Public site error:', error);
        res.status(500).type('text').send('Server error');
    }
});

// ---------- the signed-in detailer building their site ----------

router.use(protect, authorize('detailer'));

// @route   GET /api/sites/config
// @desc    Lists for the builder's dropdowns
router.get('/config', (req, res) => {
    res.json({
        success: true,
        data: {
            templates: Object.entries(TEMPLATES).map(([id, t]) => ({ id, name: t.name, primary: t.primary, accent: t.accent })),
            payments: Object.entries(PAYMENT_LABELS).map(([id, label]) => ({ id, label, needsHandle: !!PAYMENT_PATTERNS[id].re, hint: PAYMENT_PATTERNS[id].hint })),
            socials: Object.entries(SOCIAL_LABELS).map(([id, label]) => ({ id, label })),
            builderPrices: builderPrices(),
            listingPriceCents: listingCents()
        }
    });
});

// Only images the detailer uploaded themselves may be used on their site
async function ownsMedia(userId, v) {
    const ids = [v.logo, v.heroImage, ...(v.gallery || [])].filter(Boolean);
    if (!ids.length) return true;
    const found = await Media.find({ _id: { $in: ids }, owner: userId }).select('_id');
    return found.length === new Set(ids.map(String)).size;
}

async function myDetailer(req) {
    return Detailer.findOne({ userId: req.user._id }).select('businessName bio location serviceArea services rating siteSlug billing.builderPaidAt billing.comped');
}

// @route   GET /api/sites/slug-available?slug=
router.get('/slug-available', async (req, res) => {
    try {
        const slug = String(req.query.slug || '').toLowerCase();
        const problem = slugProblem(slug);
        if (problem) return res.json({ success: true, available: false, reason: problem });
        const mine = await Site.findOne({ slug }).select('detailer');
        const d = await myDetailer(req);
        const available = !mine || (d && String(mine.detailer) === String(d._id));
        res.json({ success: true, available, reason: available ? undefined : 'That web address is taken' });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error checking address' });
    }
});

// @route   GET /api/sites/me
router.get('/me', async (req, res) => {
    try {
        const detailer = await myDetailer(req);
        if (!detailer) return res.status(404).json({ success: false, error: 'Create your business listing first' });
        const site = await Site.findOne({ detailer: detailer._id });
        res.json({ success: true, data: site, suggestedSlug: slugify(detailer.businessName) });
    } catch (error) {
        console.error('Get site error:', error);
        res.status(500).json({ success: false, error: 'Server error loading your website' });
    }
});

// @route   PUT /api/sites/me
// @desc    Create or update your website. Free: you only pay when you publish.
router.put('/me', async (req, res) => {
    try {
        const detailer = await myDetailer(req);
        if (!detailer) return res.status(404).json({ success: false, error: 'Create your business listing first' });

        const { value, error } = sanitizeSite(req.body);
        if (error) return res.status(400).json({ success: false, error });
        if (!(await ownsMedia(req.user._id, value))) {
            return res.status(400).json({ success: false, error: 'One of the images is not yours. Upload it again.' });
        }

        let site = await Site.findOne({ detailer: detailer._id });
        if (!site) {
            let slug = value.slug || slugify(detailer.businessName);
            const problem = slugProblem(slug);
            if (problem) slug = `detailer-${Date.now().toString(36)}`;
            if (!value.slug) { // auto-pick: add a number until free
                let n = 2; const base = slug;
                while (await Site.exists({ slug })) slug = `${base}-${n++}`.slice(0, 40);
            }
            site = new Site({ detailer: detailer._id, slug });
        }
        if (value.slug && value.slug !== site.slug) {
            if (site.published) return res.status(400).json({ success: false, error: 'Unpublish your website before changing its web address' });
            site.slug = value.slug;
        }
        const { slug, ...rest } = value; // eslint-disable-line no-unused-vars
        site.set(rest);
        await site.save();
        res.json({ success: true, data: site });
    } catch (error) {
        if (error && error.code === 11000) return res.status(409).json({ success: false, error: 'That web address is taken. Try another.' });
        if (error && error.name === 'ValidationError') return res.status(400).json({ success: false, error: 'Some details are not valid. Please check and try again.' });
        console.error('Save site error:', error);
        res.status(500).json({ success: false, error: 'Server error saving your website' });
    }
});

// @route   GET /api/sites/me/preview
// @desc    HTML preview of your saved website (free, before you pay)
router.get('/me/preview', async (req, res) => {
    try {
        const detailer = await myDetailer(req);
        if (!detailer) return res.status(404).type('text').send('Create your business listing first');
        const site = await Site.findOne({ detailer: detailer._id });
        if (!site) return res.status(404).type('text').send('Save your website first');
        const html = renderSite(plain(site), plain(detailer), { mediaBase: `${req.protocol}://${req.get('host')}`, preview: true });
        res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).send(html);
    } catch (error) {
        console.error('Preview error:', error);
        res.status(500).type('text').send('Server error');
    }
});

// @route   POST /api/sites/me/publish   { published: true|false, acceptTerms: true }
// @desc    Publishing needs the one-time website fee for the chosen template (or a comp from the site owner).
router.post('/me/publish', async (req, res) => {
    try {
        const detailer = await Detailer.findOne({ userId: req.user._id });
        if (!detailer) return res.status(404).json({ success: false, error: 'Create your business listing first' });
        const site = await Site.findOne({ detailer: detailer._id });
        if (!site) return res.status(404).json({ success: false, error: 'Save your website first' });

        const publish = req.body && req.body.published === true;
        if (publish) {
            const b = detailer.billing || {};
            if (!(b.comped || (b.builderPaidCents || 0) >= priceFor(site.template))) {
                return res.status(402).json({ success: false, error: 'Publishing needs the one-time website fee for your chosen template.' });
            }
            if (!(req.body.acceptTerms === true || site.termsAcceptedAt)) {
                return res.status(400).json({ success: false, error: 'Please confirm the publishing terms first.' });
            }
            if (!site.termsAcceptedAt) site.termsAcceptedAt = new Date();
            detailer.siteSlug = site.slug;
        } else {
            detailer.siteSlug = undefined;
        }
        site.published = publish;
        await site.save();
        await detailer.save();
        res.json({ success: true, data: { published: site.published, slug: site.slug } });
    } catch (error) {
        console.error('Publish error:', error);
        res.status(500).json({ success: false, error: 'Server error publishing your website' });
    }
});

module.exports = router;
module.exports.publicRouter = publicRouter;
