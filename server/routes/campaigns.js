const express = require('express');
const router = express.Router();
const { Campaign, Contact, Click, Site } = require('../models');
const { protect, authorize } = require('../middleware/auth');
const withDetailer = require('../middleware/withDetailer');
const mailer = require('../services/mailer');
const templates = require('../services/emailTemplates');
const { renderCampaignEmail } = require('../services/emailRenderer');
const { safeHttps } = require('../services/siteRenderer');
const { sign, publicBase } = require('../services/signing');

router.use(protect, authorize('detailer'), withDetailer);

const MAX_RECIPIENTS = 500;                                  // per email blast
const monthlyLimit = () => Number(process.env.EMAIL_MONTHLY_LIMIT || 1000);
const OID = /^[a-f\d]{24}$/i;

const PAID_OR_COMPED = d => d.billing && (d.billing.comped || ['active', 'trialing'].includes(d.billing.subscriptionStatus));

function sendProblem(d) {
    if (d.status !== 'approved') return 'Your listing must be approved before you can send email.';
    if (!PAID_OR_COMPED(d)) return 'Start your listing to send email to your customers.';
    if (!(d.emailSettings && d.emailSettings.mailingAddress)) return 'Add your business mailing address first. The law requires it in every marketing email.';
    return null;
}

function parseCampaign(b, partial) {
    const out = {};
    const str = (k, max, req) => {
        if (b[k] === undefined && partial) return null;
        const v = typeof b[k] === 'string' ? b[k].replace(/\r\n/g, '\n').trim() : '';
        if (req && !v) return `Fill in the ${k === 'body' ? 'message' : k}`;
        if (v.length > max) return `The ${k === 'body' ? 'message' : k} is too long (limit ${max} characters)`;
        out[k] = v; return null;
    };
    const err = str('name', 80, true) || str('subject', 150, true) || str('body', 3000, true) || str('buttonLabel', 30) || str('buttonUrl', 300);
    if (err) return { error: err };
    if (b.template !== undefined) { if (!templates.some(t => t.id === b.template)) return { error: 'Choose a template from the list' }; out.template = b.template; }
    if (out.buttonUrl) { const u = safeHttps(out.buttonUrl); if (!u) return { error: 'The button link must start with https://' }; out.buttonUrl = u; }
    if (Boolean(out.buttonUrl) !== Boolean(out.buttonLabel)) return { error: 'A button needs both text and a link' };
    if (b.extraLinks !== undefined) {
        if (!Array.isArray(b.extraLinks) || b.extraLinks.length > 3) return { error: 'Add up to 3 extra links' };
        out.extraLinks = [];
        for (const l of b.extraLinks) {
            const url = l && safeHttps(l.url); const label = String((l && l.label) || '').trim().slice(0, 40);
            if (!url || !label || url.length > 300) return { error: 'Each extra link needs a name and a full https:// address' };
            out.extraLinks.push({ label, url });
        }
    }
    return { value: out };
}

async function brandColor(detailerId) {
    const site = await Site.findOne({ detailer: detailerId }).select('theme template');
    return site && site.theme && site.theme.primary ? site.theme.primary : undefined;
}

// @route   GET /api/campaigns/templates
router.get('/templates', (req, res) => res.json({ success: true, data: templates }));

// @route   GET/PUT /api/campaigns/settings   (mailing address and reply-to)
router.get('/settings', (req, res) => {
    const s = req.detailer.emailSettings || {};
    res.json({ success: true, data: { mailingAddress: s.mailingAddress || '', replyTo: s.replyTo || '', canSend: !sendProblem(req.detailer), problem: sendProblem(req.detailer), emailReady: mailer.ready(), monthlyLimit: monthlyLimit() } });
});
router.put('/settings', async (req, res) => {
    try {
        const mailingAddress = String(req.body.mailingAddress || '').replace(/[<>]/g, '').trim();
        const replyTo = String(req.body.replyTo || '').trim().toLowerCase();
        if (mailingAddress.length < 8 || mailingAddress.length > 200) return res.status(400).json({ success: false, error: 'Enter your full business mailing address (street, city, state, zip). A P.O. box is fine.' });
        if (replyTo && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(replyTo)) return res.status(400).json({ success: false, error: 'Enter a valid reply-to email address' });
        req.detailer.emailSettings = { mailingAddress, replyTo };
        await req.detailer.save();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error saving email settings' });
    }
});

// @route   GET /api/campaigns   (your emails with click totals)
router.get('/', async (req, res) => {
    try {
        const list = await Campaign.find({ detailer: req.detailer._id }).sort({ createdAt: -1 }).limit(100);
        const stats = await Click.aggregate([
            { $match: { detailer: req.detailer._id, campaign: { $in: list.map(c => c._id) } } },
            { $group: { _id: '$campaign', clicks: { $sum: 1 }, people: { $addToSet: '$contact' } } }
        ]);
        const byId = new Map(stats.map(s => [String(s._id), s]));
        res.json({ success: true, data: list.map(c => { const o = c.toObject(); const s = byId.get(String(c._id)); o.clicks = s ? s.clicks : 0; o.uniqueClicks = s ? s.people.length : 0; return o; }) });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error loading emails' });
    }
});

// @route   POST /api/campaigns   (create a draft)
router.post('/', async (req, res) => {
    try {
        const { value, error } = parseCampaign(req.body || {}, false);
        if (error) return res.status(400).json({ success: false, error });
        const c = await Campaign.create({ ...value, detailer: req.detailer._id, status: 'draft' });
        res.status(201).json({ success: true, data: c });
    } catch (error) {
        console.error('Create campaign error:', error);
        res.status(500).json({ success: false, error: 'Server error saving email' });
    }
});

async function ownCampaign(req, res) {
    if (!OID.test(req.params.id)) { res.status(404).json({ success: false, error: 'Email not found' }); return null; }
    const c = await Campaign.findOne({ _id: req.params.id, detailer: req.detailer._id });
    if (!c) res.status(404).json({ success: false, error: 'Email not found' });
    return c;
}

// @route   GET /api/campaigns/:id   (with per-link click counts)
router.get('/:id', async (req, res) => {
    try {
        const c = await ownCampaign(req, res); if (!c) return;
        const rows = await Click.aggregate([
            { $match: { detailer: req.detailer._id, campaign: c._id } },
            { $group: { _id: '$index', clicks: { $sum: 1 }, people: { $addToSet: '$contact' } } }
        ]);
        const links = [{ label: c.buttonLabel || 'Button', url: c.buttonUrl }, ...(c.extraLinks || [])].map((l, i) => {
            const r = rows.find(x => x._id === i);
            return { index: i, label: l.label, url: l.url, clicks: r ? r.clicks : 0, uniqueClicks: r ? r.people.length : 0 };
        }).filter(l => l.url);
        res.json({ success: true, data: c, links });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error loading email' });
    }
});

// @route   PUT /api/campaigns/:id   (drafts only)
router.put('/:id', async (req, res) => {
    try {
        const c = await ownCampaign(req, res); if (!c) return;
        if (c.status !== 'draft') return res.status(409).json({ success: false, error: 'This email was already sent and cannot be changed.' });
        const { value, error } = parseCampaign({ ...c.toObject(), ...req.body }, false);
        if (error) return res.status(400).json({ success: false, error });
        c.set(value); await c.save();
        res.json({ success: true, data: c });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error saving email' });
    }
});

// @route   DELETE /api/campaigns/:id   (drafts only)
router.delete('/:id', async (req, res) => {
    try {
        const c = await ownCampaign(req, res); if (!c) return;
        if (c.status !== 'draft') return res.status(409).json({ success: false, error: 'Sent emails are kept for your records.' });
        await c.deleteOne();
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error deleting email' });
    }
});

// Rendered the same way as the real email, with links pointing straight to their destinations
function previewOf(c, d, who, color) {
    const direct = i => (i === 0 ? c.buttonUrl : (c.extraLinks[i - 1] || {}).url);
    return renderCampaignEmail({ campaign: c, detailer: d, contact: who, trackUrl: direct, unsubscribeUrl: `${publicBase()}/u/preview`, brandColor: color });
}

// @route   GET /api/campaigns/:id/preview   (HTML)
router.get('/:id/preview', async (req, res) => {
    try {
        const c = await ownCampaign(req, res); if (!c) return;
        const { html } = previewOf(c, req.detailer, { name: 'Alex Customer' }, await brandColor(req.detailer._id));
        res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).send(html);
    } catch (error) {
        res.status(500).type('text').send('Server error');
    }
});

// @route   POST /api/campaigns/:id/test   (sends one copy to YOUR email only)
router.post('/:id/test', async (req, res) => {
    try {
        const c = await ownCampaign(req, res); if (!c) return;
        const problem = sendProblem(req.detailer); if (problem) return res.status(403).json({ success: false, error: problem });
        if (!mailer.ready()) return res.status(503).json({ success: false, error: 'Email sending is not set up yet' });
        const m = previewOf(c, req.detailer, { name: req.user.name }, await brandColor(req.detailer._id));
        const r = await mailer.sendBatch([{ to: req.user.email, subject: `[Test] ${m.subject}`, html: m.html, text: m.text, fromName: req.detailer.businessName, replyTo: req.detailer.emailSettings.replyTo || undefined }]);
        if (!r.ok) return res.status(502).json({ success: false, error: 'The test email could not be sent. Please try again.' });
        res.json({ success: true, message: `Test sent to ${req.user.email}` });
    } catch (error) {
        console.error('Test email error:', error.message);
        res.status(error.status || 500).json({ success: false, error: error.status === 503 ? error.message : 'Server error sending test' });
    }
});

// Sends in batches of 100. Runs in the background after the request has returned.
async function deliver(campaign, detailer, contacts, color) {
    const base = publicBase();
    const replyTo = (detailer.emailSettings && detailer.emailSettings.replyTo) || undefined;
    let sent = 0, failed = 0;
    for (let i = 0; i < contacts.length; i += 100) {
        const chunk = contacts.slice(i, i + 100);
        const messages = chunk.map(ct => {
            const cid = String(campaign._id), tid = String(ct._id);
            const unsub = `${base}/u/${tid}.${sign('u', tid)}`;
            const m = renderCampaignEmail({
                campaign, detailer, contact: ct, brandColor: color, unsubscribeUrl: unsub,
                trackUrl: idx => `${base}/t/c/${cid}/${tid}/${idx}/${sign('c', cid, tid, idx)}`
            });
            return { to: ct.email, subject: m.subject, html: m.html, text: m.text, fromName: detailer.businessName, replyTo,
                headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
        });
        try {
            const r = await mailer.sendBatch(messages);
            if (r.ok) sent += chunk.length; else failed += chunk.length;
        } catch (e) { failed += chunk.length; }
        await Campaign.updateOne({ _id: campaign._id }, { $set: { sentCount: sent, failedCount: failed } });
    }
    await Campaign.updateOne({ _id: campaign._id }, { $set: { status: sent === 0 ? 'failed' : 'sent', sentAt: new Date(), sentCount: sent, failedCount: failed } });
}

// @route   POST /api/campaigns/:id/send   (to every customer who has not unsubscribed)
router.post('/:id/send', async (req, res) => {
    try {
        const c = await ownCampaign(req, res); if (!c) return;
        const problem = sendProblem(req.detailer); if (problem) return res.status(403).json({ success: false, error: problem });
        if (!mailer.ready() || !publicBase()) return res.status(503).json({ success: false, error: 'Email sending is not set up yet' });
        if (c.status !== 'draft') return res.status(409).json({ success: false, error: 'This email was already sent.' });

        const contacts = await Contact.find({ detailer: req.detailer._id, unsubscribed: false }).select('email name').limit(MAX_RECIPIENTS + 1);
        if (contacts.length === 0) return res.status(400).json({ success: false, error: 'You have no customers to email yet.' });
        if (contacts.length > MAX_RECIPIENTS) return res.status(400).json({ success: false, error: `One email can go to up to ${MAX_RECIPIENTS} customers.` });

        const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
        const used = await Campaign.aggregate([{ $match: { detailer: req.detailer._id, createdAt: { $gte: start } } }, { $group: { _id: null, n: { $sum: '$recipientCount' } } }]);
        if ((used[0] ? used[0].n : 0) + contacts.length > monthlyLimit()) {
            return res.status(429).json({ success: false, error: `That would go over your monthly limit of ${monthlyLimit()} emails.` });
        }

        // Only one request can move a draft to "sending", so a double click cannot send twice
        const locked = await Campaign.findOneAndUpdate({ _id: c._id, detailer: req.detailer._id, status: 'draft' }, { $set: { status: 'sending', recipientCount: contacts.length, sentCount: 0, failedCount: 0 } }, { new: true });
        if (!locked) return res.status(409).json({ success: false, error: 'This email is already being sent.' });

        const color = await brandColor(req.detailer._id);
        res.status(202).json({ success: true, message: `Sending to ${contacts.length} customers`, recipientCount: contacts.length });
        deliver(locked, req.detailer, contacts, color).catch(e => console.error('Deliver error:', e.message));
    } catch (error) {
        console.error('Send campaign error:', error);
        res.status(500).json({ success: false, error: 'Server error sending email' });
    }
});

module.exports = router;
module.exports.deliver = deliver;
