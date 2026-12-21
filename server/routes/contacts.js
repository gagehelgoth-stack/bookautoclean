const express = require('express');
const router = express.Router();
const { Contact } = require('../models');
const { protect, authorize } = require('../middleware/auth');
const withDetailer = require('../middleware/withDetailer');
const { toCsv } = require('../services/csv');

// Every query below is filtered by req.detailer._id, so a detailer can only ever see their own customers.
router.use(protect, authorize('detailer'), withDetailer);

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
const MAX_IMPORT = 1000;
const MAX_CONTACTS = 5000;

function clean(c) {
    const email = String((c && c.email) || '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) return null;
    const name = String((c && c.name) || '').replace(/[<>\r\n]/g, ' ').trim().slice(0, 100);
    const phone = String((c && c.phone) || '').replace(/[^0-9+()\-.\s]/g, '').trim().slice(0, 30);
    return { email, name, phone };
}

// @route   GET /api/contacts?q=&page=
router.get('/', async (req, res) => {
    try {
        const filter = { detailer: req.detailer._id };
        const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 50) : '';
        if (q) {
            const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ name: rx }, { email: rx }];
        }
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const [data, total, subscribed] = await Promise.all([
            Contact.find(filter).sort({ createdAt: -1 }).skip((page - 1) * 200).limit(200).select('-user -__v'),
            Contact.countDocuments(filter),
            Contact.countDocuments({ detailer: req.detailer._id, unsubscribed: false })
        ]);
        res.json({ success: true, total, subscribed, page, data });
    } catch (error) {
        console.error('List contacts error:', error);
        res.status(500).json({ success: false, error: 'Server error loading customers' });
    }
});

// @route   GET /api/contacts/export  (CSV of your own customers)
router.get('/export', async (req, res) => {
    try {
        const rows = await Contact.find({ detailer: req.detailer._id }).sort({ createdAt: -1 }).limit(MAX_CONTACTS);
        res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="my-customers.csv"' });
        res.send(toCsv(rows, [
            { label: 'Name', key: 'name' }, { label: 'Email', key: 'email' }, { label: 'Phone', key: 'phone' },
            { label: 'Source', key: 'source' }, { label: 'Unsubscribed', get: r => (r.unsubscribed ? 'yes' : 'no') },
            { label: 'Added', get: r => (r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : '') }
        ]));
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error exporting customers' });
    }
});

// @route   POST /api/contacts   { name, email, phone, confirmed: true }
router.post('/', async (req, res) => {
    try {
        if (req.body.confirmed !== true) {
            return res.status(400).json({ success: false, error: 'Please confirm this person is your customer.' });
        }
        const c = clean(req.body);
        if (!c) return res.status(400).json({ success: false, error: 'Enter a valid email address' });
        if ((await Contact.countDocuments({ detailer: req.detailer._id })) >= MAX_CONTACTS) {
            return res.status(400).json({ success: false, error: `You can store up to ${MAX_CONTACTS} customers.` });
        }
        const r = await Contact.updateOne({ detailer: req.detailer._id, email: c.email }, { $setOnInsert: { ...c, source: 'manual' } }, { upsert: true });
        res.status(r.upsertedCount ? 201 : 200).json({ success: true, added: r.upsertedCount ? 1 : 0, message: r.upsertedCount ? 'Customer added' : 'That customer is already on your list' });
    } catch (error) {
        console.error('Add contact error:', error);
        res.status(500).json({ success: false, error: 'Server error adding customer' });
    }
});

// @route   POST /api/contacts/import   { contacts: [{name,email,phone}], confirmed: true }
// Anyone who unsubscribed stays unsubscribed: existing rows are never overwritten.
router.post('/import', async (req, res) => {
    try {
        const list = req.body.contacts;
        if (req.body.confirmed !== true) return res.status(400).json({ success: false, error: 'Please confirm these are your customers.' });
        if (!Array.isArray(list) || list.length === 0 || list.length > MAX_IMPORT) {
            return res.status(400).json({ success: false, error: `Import between 1 and ${MAX_IMPORT} customers at a time.` });
        }
        const seen = new Set(); const ops = []; let invalid = 0;
        for (const raw of list) {
            const c = clean(raw);
            if (!c) { invalid++; continue; }
            if (seen.has(c.email)) continue;
            seen.add(c.email);
            ops.push({ updateOne: { filter: { detailer: req.detailer._id, email: c.email }, update: { $setOnInsert: { ...c, source: 'import', detailer: req.detailer._id } }, upsert: true } });
        }
        if ((await Contact.countDocuments({ detailer: req.detailer._id })) + ops.length > MAX_CONTACTS) {
            return res.status(400).json({ success: false, error: `That would go over the ${MAX_CONTACTS} customer limit.` });
        }
        const r = ops.length ? await Contact.bulkWrite(ops, { ordered: false }) : { upsertedCount: 0 };
        res.json({ success: true, added: r.upsertedCount, alreadyOnList: ops.length - r.upsertedCount, invalid });
    } catch (error) {
        console.error('Import contacts error:', error);
        res.status(500).json({ success: false, error: 'Server error importing customers' });
    }
});

// @route   PATCH /api/contacts/:id   { name, phone }
router.patch('/:id', async (req, res) => {
    try {
        if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(404).json({ success: false, error: 'Customer not found' });
        const set = {};
        if (typeof req.body.name === 'string') set.name = req.body.name.replace(/[<>\r\n]/g, ' ').trim().slice(0, 100);
        if (typeof req.body.phone === 'string') set.phone = req.body.phone.replace(/[^0-9+()\-.\s]/g, '').trim().slice(0, 30);
        const c = await Contact.findOneAndUpdate({ _id: req.params.id, detailer: req.detailer._id }, { $set: set }, { new: true });
        if (!c) return res.status(404).json({ success: false, error: 'Customer not found' });
        res.json({ success: true, data: c });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error updating customer' });
    }
});

// @route   DELETE /api/contacts/:id
router.delete('/:id', async (req, res) => {
    try {
        if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(404).json({ success: false, error: 'Customer not found' });
        const c = await Contact.findOneAndDelete({ _id: req.params.id, detailer: req.detailer._id });
        if (!c) return res.status(404).json({ success: false, error: 'Customer not found' });
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error deleting customer' });
    }
});

module.exports = router;
