const express = require('express');
const bcrypt = require('bcryptjs');
const { body } = require('express-validator');
const router = express.Router();
const { User } = require('../models');
const { signToken, protect } = require('../middleware/auth');
const validate = require('../middleware/validate');

// Used so a wrong email takes as long to reject as a wrong password
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function publicUser(user) {
    return {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone,
        marketingOptIn: user.marketingOptIn,
        savedDetailer: user.savedDetailer || null
    };
}

// @route   POST /api/auth/register
// @desc    Create a free customer or detailer account
// @access  Public
router.post(
    '/register',
    [
        body('name').trim().isLength({ min: 1, max: 100 }).withMessage('Enter your name'),
        body('email').trim().isEmail().withMessage('Enter a valid email address').normalizeEmail(),
        // bcrypt only uses the first 72 bytes, so longer passwords are refused
        body('password')
            .isString().withMessage('Enter a password')
            .isLength({ min: 8, max: 72 }).withMessage('Use a password between 8 and 72 characters'),
        // Admin accounts can never be created here
        body('role').optional().isIn(['customer', 'detailer']).withMessage('Choose customer or detailer'),
        body('phone').optional({ checkFalsy: true }).trim().isLength({ max: 30 }).withMessage('Enter a valid phone number'),
        body('marketingOptIn').optional().isBoolean().withMessage('Invalid email preference').toBoolean()
    ],
    validate,
    async (req, res) => {
        try {
            const { name, email, password, phone, role, marketingOptIn } = req.body;

            const user = new User({
                name,
                email,
                password,
                phone,
                role: role || 'customer',
                marketingOptIn: role === 'detailer' ? false : !!marketingOptIn
            });
            await user.save();

            res.status(201).json({
                success: true,
                token: signToken(user),
                user: publicUser(user)
            });
        } catch (error) {
            if (error && error.code === 11000) {
                return res.status(409).json({
                    success: false,
                    error: 'An account with this email already exists. Try signing in.'
                });
            }
            console.error('Register error:', error);
            res.status(500).json({ success: false, error: 'Server error creating account' });
        }
    }
);

// @route   POST /api/auth/login
// @desc    Sign in and receive a token
// @access  Public
router.post(
    '/login',
    [
        body('email').trim().isEmail().withMessage('Enter a valid email address').normalizeEmail(),
        body('password').isString().isLength({ min: 1, max: 72 }).withMessage('Enter your password')
    ],
    validate,
    async (req, res) => {
        try {
            const { email, password } = req.body;
            const user = await User.findOne({ email }).select('+password');

            const ok = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
            if (!user || !ok || !user.isActive) {
                return res.status(401).json({ success: false, error: 'Incorrect email or password' });
            }

            res.json({
                success: true,
                token: signToken(user),
                user: publicUser(user)
            });
        } catch (error) {
            console.error('Login error:', error);
            res.status(500).json({ success: false, error: 'Server error signing in' });
        }
    }
);

// @route   GET /api/auth/me
// @desc    Get the signed-in user
// @access  Private
router.get('/me', protect, (req, res) => {
    res.json({ success: true, user: publicUser(req.user) });
});

module.exports = router;
