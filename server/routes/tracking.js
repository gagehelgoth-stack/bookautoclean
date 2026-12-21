// Public endpoints: tracked-link redirects and the unsubscribe page. Nothing here needs a login.
const express = require('express');
const router = express.Router();
const { Campaign, Contact, Click, TrackedLink, Detailer } = require('../models');
const { verify } = require('../services/signing');
const { safeHttps, esc } = require('../services/siteRenderer');

const OID = /^[a-f\d]{24}$/i;
// Mail scanners and link previewers often open links automatically. Do not count those as customer clicks.
const BOT = /bot|crawl|spider|preview|scan|fetch|proxy|monitor|curl|wget|python|java|headless/i;
const isBot = req => BOT.test(String(req.get('user-agent') || '')) || req.method === 'HEAD';

// Email link: /t/c/:campaignId/:contactId/:index/:sig. The destination comes from the saved campaign, never from the URL.
router.get('/t/c/:cid/:tid/:idx/:sig', async (req, res) => {
    try {
        const { cid, tid, idx, sig } = req.params;
        if (!OID.test(cid) || !OID.test(tid) || !/^[0-3]$/.test(idx) || !verify(sig, 'c', cid, tid, Number(idx))) return res.status(404).type('text').send('Link not found');
        const c = await Campaign.findById(cid).select('detailer buttonUrl extraLinks');
        if (!c) return res.status(404).type('text').send('Link not found');
        const i = Number(idx);
        const dest = safeHttps(i === 0 ? c.buttonUrl : (c.extraLinks[i - 1] || {}).url);
        if (!dest) return res.status(404).type('text').send('Link not found');
        if (!isBot(req)) await Click.create({ detailer: c.detailer, campaign: c._id, contact: tid, index: i }).catch(() => {});
        res.set('Cache-Control', 'no-store').redirect(302, dest);
    } catch (error) {
        res.status(404).type('text').send('Link not found');
    }
});

// Detailer's own short link: /t/l/:code
router.get('/t/l/:code', async (req, res) => {
    try {
        if (!/^[A-Za-z0-9_-]{6,12}$/.test(req.params.code)) return res.status(404).type('text').send('Link not found');
        const l = await TrackedLink.findOne({ code: req.params.code });
        const dest = l && safeHttps(l.url);
        if (!dest) return res.status(404).type('text').send('Link not found');
        if (!isBot(req)) await Click.create({ detailer: l.detailer, link: l._id }).catch(() => {});
        res.set('Cache-Control', 'no-store').redirect(302, dest);
    } catch (error) {
        res.status(404).type('text').send('Link not found');
    }
});

const page = (title, inner) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="font-family:Arial,sans-serif;background:#f2f5f9;margin:0"><div style="max-width:440px;margin:60px auto;background:#fff;padding:32px;border-radius:12px;text-align:center">${inner}</div></body></html>`;

function parseToken(t) {
    const [id, sig] = String(t).split('.');
    return OID.test(id || '') && sig && verify(sig, 'u', id) ? id : null;
}

// Unsubscribe: GET shows a button (so link scanners cannot unsubscribe people by accident); POST does it.
router.get('/u/:token', async (req, res) => {
    const id = parseToken(req.params.token);
    if (!id) return res.status(404).type('html').send(page('Link not valid', '<h2>This link is not valid</h2>'));
    const c = await Contact.findById(id).select('detailer unsubscribed').catch(() => null);
    const d = c && await Detailer.findById(c.detailer).select('businessName').catch(() => null);
    if (!c || !d) return res.status(404).type('html').send(page('Link not valid', '<h2>This link is not valid</h2>'));
    const inner = c.unsubscribed
        ? `<h2>You are unsubscribed</h2><p>You will not get more emails from ${esc(d.businessName)}.</p>`
        : `<h2>Unsubscribe</h2><p>Stop emails from <b>${esc(d.businessName)}</b>?</p><form method="post"><button style="background:#0B2D63;color:#fff;border:0;padding:12px 24px;border-radius:8px;font-size:16px;cursor:pointer">Yes, unsubscribe me</button></form>`;
    res.type('html').send(page('Unsubscribe', inner));
});

router.post('/u/:token', async (req, res) => {
    const id = parseToken(req.params.token);
    if (!id) return res.status(404).type('html').send(page('Link not valid', '<h2>This link is not valid</h2>'));
    await Contact.updateOne({ _id: id }, { $set: { unsubscribed: true, unsubscribedAt: new Date() } });
    res.type('html').send(page('Unsubscribed', '<h2>You are unsubscribed</h2><p>You will not get more of these emails.</p>'));
});

module.exports = router;
