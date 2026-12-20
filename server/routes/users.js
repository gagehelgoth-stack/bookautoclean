const express = require('express');
const { body, param } = require('express-validator');
const router = express.Router();
const { Detailer } = require('../models');
const { protect } = require('../middleware/auth');
const validate = require('../middleware/validate');

router.use(protect);

// @route   PUT /api/users/me
// @desc    Update your name, phone or email preferences
// @access  Private
router.put(
    '/me',
    [
        body('name').optional().trim().isLength({ min: 1, max: 100 }).withMessage('Enter your name'),
        body('phone').optional({ checkFalsy: true }).trim().isLength({ max: 30 }).withMessage('Enter a valid phone number'),
        body('marketingOptIn').optional().isBoolean().withMessage('Invalid email preference').toBoolean()
    ],
    validate,
    async (req, res) => {
        try {
            // Only these fields can be changed here (never role, email or password)
            ['name', 'phone', 'marketingOptIn'].forEach(field => {
                if (req.body[field] !== undefined) req.user[field] = req.body[field];
            });
            await req.user.save();
            res.json({
                success: true,
                user: {
                    id: req.user._id,
                    name: req.user.name,
                    email: req.user.email,
                    role: req.user.role,
                    phone: req.user.phone,
                    marketingOptIn: req.user.marketingOptIn,
                    savedDetailer: req.user.savedDetailer || null
                }
            });
        } catch (error) {
            console.error('Update profile error:', error);
            res.status(500).json({ success: false, error: 'Server error updating your account' });
        }
    }
);

// @route   PUT /api/users/me/saved-detailer/:detailerId
// @desc    Save a detailer as your favorite
// @access  Private
router.put(
    '/me/saved-detailer/:detailerId',
    [param('detailerId').isMongoId().withMessage('Invalid detailer')],
    validate,
    async (req, res) => {
        try {
            const detailer = await Detailer.findOne({ _id: req.params.detailerId, status: 'approved' }).select('_id');
            if (!detailer) {
                return res.status(404).json({ success: false, error: 'Detailer not found' });
            }
            req.user.savedDetailer = detailer._id;
            await req.user.save();
            res.json({ success: true, savedDetailer: detailer._id });
        } catch (error) {
            console.error('Save detailer error:', error);
            res.status(500).json({ success: false, error: 'Server error saving detailer' });
        }
    }
);

// @route   DELETE /api/users/me/saved-detailer
// @desc    Remove your saved detailer
// @access  Private
router.delete('/me/saved-detailer', async (req, res) => {
    try {
        req.user.savedDetailer = undefined;
        await req.user.save();
        res.json({ success: true, savedDetailer: null });
    } catch (error) {
        console.error('Remove saved detailer error:', error);
        res.status(500).json({ success: false, error: 'Server error removing saved detailer' });
    }
});

module.exports = router;
