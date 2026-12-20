const express = require('express');
const { body, param, query } = require('express-validator');
const router = express.Router();
const { Detailer } = require('../models');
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

module.exports = router;
