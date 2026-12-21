const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { TrackedLink, Click } = require('../models');
const { protect, authorize } = require('../middleware/auth');
const withDetailer = require('../middleware/withDetailer');
const { safeHttps } = require('../services/siteRenderer');
const { publicBase } = require('../services/signing');

router.use(protect, authorize('detailer'), withDetailer);

// @route   GET /api/links   (your tracking links with click counts)
router.get('/', async (req, res) => {
    try {
        const links = await TrackedLink.find({ detailer: req.detailer._id }).sort({ createdAt: -1 }).limit(50);
        const since = new Date(Date.now() - 30 * 86400000);
        const stats = await Click.aggregate([
            { $match: { detailer: req.detailer._id, link: { $in: links.map(l => l._id) } } },
            { $group: { _id: '$link', total: { $sum: 1 }, last30: { $sum: { $cond: [{ $gte: ['$at', since] }, 1, 0] } } } }
        ]);
        const byId = new Map(stats.map(s => [String(s._id), s]));
        res.json({ success: true, data: links.map(l => ({ id: l._id, name: l.name, url: l.url, shortUrl: `${publicBase()}/t/l/${l.code}`, createdAt: l.createdAt,
            clicks: (byId.get(String(l._id)) || {}).total || 0, clicksLast30Days: (byId.get(String(l._id)) || {}).last30 || 0 })) });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error loading links' });
    }
});

// @route   POST /api/links   { name, url }
router.post('/', async (req, res) => {
    try {
        const name = String(req.body.name || '').replace(/[<>\r\n]/g, ' ').trim();
        const url = safeHttps(req.body.url);
        if (!name || name.length > 60) return res.status(400).json({ success: false, error: 'Give the link a short name, like "Instagram bio"' });
        if (!url || url.length > 300) return res.status(400).json({ success: false, error: 'Enter the full address, starting with https://' });
        if ((await TrackedLink.countDocuments({ detailer: req.detailer._id })) >= 50) return res.status(400).json({ success: false, error: 'You can have up to 50 tracking links.' });
        const link = await TrackedLink.create({ detailer: req.detailer._id, name, url, code: crypto.randomBytes(6).toString('base64url') });
        res.status(201).json({ success: true, data: { id: link._id, name, url, shortUrl: `${publicBase()}/t/l/${link.code}`, clicks: 0, clicksLast30Days: 0 } });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error creating link' });
    }
});

// @route   DELETE /api/links/:id
router.delete('/:id', async (req, res) => {
    try {
        if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(404).json({ success: false, error: 'Link not found' });
        const l = await TrackedLink.findOneAndDelete({ _id: req.params.id, detailer: req.detailer._id });
        if (!l) return res.status(404).json({ success: false, error: 'Link not found' });
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error deleting link' });
    }
});

module.exports = router;
