const express = require('express');
const router = express.Router();
const { Media, Site } = require('../models');
const { protect, authorize } = require('../middleware/auth');

const MAX_BYTES = 2 * 1024 * 1024;   // 2 MB per image
const MAX_PER_USER = 30;

// Check the real file signature; the Content-Type header alone can be faked.
function sniff(buf) {
    if (buf.length > 12 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    return null;
}

// @route   POST /api/media
// @desc    Upload a PNG, JPEG or WebP (max 2 MB) as the raw request body. Returns its id.
// @access  Private (detailer)
router.post(
    '/',
    protect,
    authorize('detailer'),
    express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: MAX_BYTES }),
    async (req, res) => {
        try {
            const buf = req.body;
            if (!Buffer.isBuffer(buf) || buf.length === 0) {
                return res.status(400).json({ success: false, error: 'Upload a PNG, JPG or WebP image (max 2 MB)' });
            }
            const type = sniff(buf);
            if (!type) {
                return res.status(400).json({ success: false, error: 'That file is not a valid PNG, JPG or WebP image' });
            }
            if ((await Media.countDocuments({ owner: req.user._id })) >= MAX_PER_USER) {
                return res.status(400).json({ success: false, error: `You can store up to ${MAX_PER_USER} images. Delete some you no longer use.` });
            }
            const media = await Media.create({ owner: req.user._id, contentType: type, size: buf.length, data: buf });
            res.status(201).json({ success: true, data: { id: media._id, contentType: type, size: buf.length } });
        } catch (error) {
            console.error('Upload error:', error);
            res.status(500).json({ success: false, error: 'Server error uploading image' });
        }
    }
);

// Upload errors from the body parser (too large, etc.)
router.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') {
        return res.status(413).json({ success: false, error: 'Image is too large. The limit is 2 MB.' });
    }
    next(err);
});

// @route   GET /api/media/:id
// @desc    Public image (used on published websites)
// @access  Public
router.get('/:id', async (req, res) => {
    try {
        if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(404).end();
        const media = await Media.findById(req.params.id);
        if (!media) return res.status(404).end();
        res.set({
            'Content-Type': media.contentType,
            'X-Content-Type-Options': 'nosniff',
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'Cache-Control': 'public, max-age=86400'
        });
        res.send(media.data);
    } catch (error) {
        res.status(404).end();
    }
});

// @route   DELETE /api/media/:id
// @desc    Delete one of your images and remove it from your site
// @access  Private (detailer)
router.delete('/:id', protect, authorize('detailer'), async (req, res) => {
    try {
        if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(404).json({ success: false, error: 'Image not found' });
        const media = await Media.findOneAndDelete({ _id: req.params.id, owner: req.user._id });
        if (!media) return res.status(404).json({ success: false, error: 'Image not found' });
        await Site.updateMany({ logo: media._id }, { $unset: { logo: 1 } });
        await Site.updateMany({ heroImage: media._id }, { $unset: { heroImage: 1 } });
        await Site.updateMany({ gallery: media._id }, { $pull: { gallery: media._id } });
        res.json({ success: true });
    } catch (error) {
        console.error('Delete media error:', error);
        res.status(500).json({ success: false, error: 'Server error deleting image' });
    }
});

module.exports = router;
