const express = require('express');
const { body, param, query } = require('express-validator');
const router = express.Router();
const { Detailer, Contact, User } = require('../models');
const { toCsv } = require('../services/csv');
const { protect, authorize } = require('../middleware/auth');
const validate = require('../middleware/validate');

router.use(protect, authorize('admin'));

// @route   GET /api/admin/detailers?status=pending
// @desc    List detailer listings by status (default: pending)
// @access  Admin
router.get(
    '/detailers',
    [query('status').optional().isIn(['pending', 'approved', 'suspended']).withMessage('Invalid status')],
    validate,
    async (req, res) => {
        try {
            const status = req.query.status || 'pending';
            const detailers = await Detailer.find({ status })
                .populate('userId', 'name email phone')
                .sort({ createdAt: 1 });
            res.json({ success: true, count: detailers.length, data: detailers });
        } catch (error) {
            console.error('Admin list error:', error);
            res.status(500).json({ success: false, error: 'Server error fetching detailers' });
        }
    }
);

// @route   PATCH /api/admin/detailers/:id/status
// @desc    Approve or suspend a detailer listing
// @access  Admin
router.patch(
    '/detailers/:id/status',
    [
        param('id').isMongoId().withMessage('Invalid detailer'),
        body('status').isIn(['pending', 'approved', 'suspended']).withMessage('Invalid status')
    ],
    validate,
    async (req, res) => {
        try {
            const detailer = await Detailer.findByIdAndUpdate(
                req.params.id,
                { status: req.body.status },
                { new: true }
            );
            if (!detailer) {
                return res.status(404).json({ success: false, error: 'Detailer not found' });
            }
            res.json({ success: true, data: detailer });
        } catch (error) {
            console.error('Admin status error:', error);
            res.status(500).json({ success: false, error: 'Server error updating status' });
        }
    }
);

// @route   PATCH /api/admin/detailers/:id/comp
// @desc    Give a detailer a free listing and website (for example, Detail Cartel)
// @access  Admin
router.patch(
    '/detailers/:id/comp',
    [param('id').isMongoId().withMessage('Invalid detailer'), body('comped').isBoolean().withMessage('comped must be true or false')],
    validate,
    async (req, res) => {
        try {
            const detailer = await Detailer.findByIdAndUpdate(
                req.params.id,
                { 'billing.comped': req.body.comped === true || req.body.comped === 'true' },
                { new: true }
            );
            if (!detailer) return res.status(404).json({ success: false, error: 'Detailer not found' });
            res.json({ success: true, data: detailer });
        } catch (error) {
            console.error('Admin comp error:', error);
            res.status(500).json({ success: false, error: 'Server error updating listing' });
        }
    }
);

// @route   GET /api/admin/contacts?q=&detailer=
// @desc    Every detailer's customer list, in one place (owner only)
// @access  Admin
router.get('/contacts', [query('detailer').optional().isMongoId()], validate, async (req, res) => {
    try {
        const filter = {};
        if (req.query.detailer) filter.detailer = req.query.detailer;
        const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 50) : '';
        if (q) { const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); filter.$or = [{ name: rx }, { email: rx }]; }
        const [data, total] = await Promise.all([
            Contact.find(filter).populate('detailer', 'businessName').sort({ createdAt: -1 }).limit(500),
            Contact.countDocuments(filter)
        ]);
        res.json({ success: true, total, data });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error loading customers' });
    }
});

// @route   GET /api/admin/contacts/export   (CSV of everything)
router.get('/contacts/export', async (req, res) => {
    try {
        const rows = await Contact.find({}).populate('detailer', 'businessName').sort({ createdAt: -1 }).limit(50000);
        res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="all-customers.csv"' });
        res.send(toCsv(rows, [
            { label: 'Detailer', get: r => (r.detailer ? r.detailer.businessName : '') }, { label: 'Name', key: 'name' }, { label: 'Email', key: 'email' },
            { label: 'Phone', key: 'phone' }, { label: 'Source', key: 'source' }, { label: 'Unsubscribed', get: r => (r.unsubscribed ? 'yes' : 'no') },
            { label: 'Added', get: r => (r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : '') }
        ]));
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error exporting customers' });
    }
});

// @route   GET /api/admin/customers
// @desc    Everyone who created a car-owner account, and whether they accept Book Auto Clean updates
router.get('/customers', async (req, res) => {
    try {
        const data = await User.find({ role: 'customer' }).select('name email phone marketingOptIn createdAt').sort({ createdAt: -1 }).limit(5000);
        res.json({ success: true, total: data.length, data });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Server error loading customers' });
    }
});

module.exports = router;
