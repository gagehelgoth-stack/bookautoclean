const { Detailer } = require('../models');

// Loads the signed-in detailer's listing as req.detailer. Everything a detailer sees is filtered by it.
module.exports = async function withDetailer(req, res, next) {
    try {
        const detailer = await Detailer.findOne({ userId: req.user._id });
        if (!detailer) return res.status(404).json({ success: false, error: 'Create your business listing first' });
        req.detailer = detailer;
        next();
    } catch (error) {
        console.error('withDetailer error:', error);
        res.status(500).json({ success: false, error: 'Server error' });
    }
};
