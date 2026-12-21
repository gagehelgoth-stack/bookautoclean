const express = require('express');
const { body, param } = require('express-validator');
const router = express.Router();
const zipcodes = require('zipcodes');
const { Detailer, Availability, Booking } = require('../models');
const { protect, authorize } = require('../middleware/auth');
const validate = require('../middleware/validate');

// Fields customers must never see
const PRIVATE_FIELDS = '-userId -billing -emailSettings -__v -location.address';

// A listing is public only when it is approved AND paid for (or comped by the site owner)
const PAID_OR_COMPED = {
    $or: [{ 'billing.comped': true }, { 'billing.subscriptionStatus': { $in: ['active', 'trialing'] } }]
};
const siteUrlFor = slug => (slug ? `${process.env.SITES_BASE_URL || ''}/s/${slug}` : undefined);

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

// ---------- helpers ----------

// Builds the listing from request data, copying only fields a detailer may set.
// Status, rating, featured and commission can never be set from the request.
function buildListing(src, existing) {
    const out = {};
    ['businessName', 'bio', 'website'].forEach(f => {
        if (src[f] !== undefined) out[f] = String(src[f]).trim();
    });
    if (src.experience !== undefined) out.experience = Number(src.experience);
    if (src.specialty !== undefined) out.specialty = src.specialty.map(s => String(s).trim()).filter(Boolean);

    if (src.zipCode !== undefined) {
        const place = zipcodes.lookup(String(src.zipCode));
        out.location = {
            ...(existing ? (existing.toObject().location || {}) : {}),
            zipCode: place.zip,
            city: place.city,
            state: place.state,
            latitude: place.latitude,
            longitude: place.longitude
        };
    }
    if (src.serviceArea !== undefined) {
        out.serviceArea = [...new Set(src.serviceArea.map(String))];
    }
    if (src.services !== undefined) {
        out.services = src.services.map(s => ({
            name: String(s.name).trim(),
            description: s.description ? String(s.description).trim() : undefined,
            duration: s.duration !== undefined ? Number(s.duration) : undefined,
            price: Number(s.price)
        }));
    }
    if (src.availability !== undefined) {
        out.availability = {};
        DAYS.forEach(day => {
            const d = src.availability[day];
            if (d) out.availability[day] = { start: d.start, end: d.end, available: !!d.available };
        });
    }
    return out;
}

const isZip = v => /^\d{5}$/.test(String(v)) && !!zipcodes.lookup(String(v));
const timeOk = v => v === undefined || /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v));

function listingRules(isCreate) {
    const opt = isCreate ? chain => chain : chain => chain.optional();
    return [
        opt(body('businessName').trim().isLength({ min: 2, max: 100 }).withMessage('Enter your business name')),
        body('bio').optional().isString().trim().isLength({ max: 500 }).withMessage('Keep the description under 500 characters'),
        body('website').optional({ checkFalsy: true }).trim()
            .isURL({ protocols: ['http', 'https'], require_protocol: true, require_tld: true }).withMessage('Enter your full website address, starting with https://')
            .isLength({ max: 300 }).withMessage('That website address is too long'),
        body('experience').optional().isFloat({ min: 0, max: 80 }).withMessage('Enter your years of experience as a number'),
        body('specialty').optional().isArray({ max: 12 }).withMessage('Specialties must be a list')
            .bail().custom(a => a.every(s => typeof s === 'string' && s.length <= 40)).withMessage('Each specialty must be under 40 characters'),
        opt(body('zipCode').custom(isZip).withMessage('Enter a valid 5-digit US zip code for your business')),
        body('serviceArea').optional().isArray({ max: 150 }).withMessage('Service area must be a list of zip codes')
            .bail().custom(a => a.every(isZip)).withMessage('Every service area zip code must be a valid 5-digit US zip code'),
        body('services').optional().isArray({ max: 40 }).withMessage('Services must be a list')
            .bail().custom(a => a.every(s =>
                s && typeof s.name === 'string' && s.name.trim().length > 0 && s.name.length <= 80 &&
                Number.isFinite(Number(s.price)) && Number(s.price) >= 0 && Number(s.price) <= 10000 &&
                (s.duration === undefined || (Number.isFinite(Number(s.duration)) && Number(s.duration) > 0 && Number(s.duration) <= 1440)) &&
                (s.description === undefined || (typeof s.description === 'string' && s.description.length <= 300))
            )).withMessage('Each service needs a name and a price of $0 to $10,000'),
        body('availability').optional().isObject().withMessage('Availability must list your hours by day')
            .bail().custom(a => DAYS.every(day => !a[day] || (timeOk(a[day].start) && timeOk(a[day].end)))).withMessage('Use 24-hour times like 08:00 for your hours')
    ];
}

// A detailer may only change their own listing (admins may change any)
async function ownsDetailer(req, res, next) {
    try {
        const detailer = await Detailer.findById(req.params.id).select('userId');
        if (!detailer) return res.status(404).json({ success: false, error: 'Detailer not found' });
        const isOwner = String(detailer.userId) === String(req.user._id);
        if (!isOwner && req.user.role !== 'admin') {
            return res.status(403).json({ success: false, error: 'You do not have permission to do that' });
        }
        next();
    } catch (error) {
        console.error('Ownership check error:', error);
        res.status(500).json({ success: false, error: 'Server error' });
    }
}

// ---------- public search ----------

// @route   GET /api/detailers
// @desc    Search approved detailers (zip code radius, rating)
// @access  Public
router.get('/', async (req, res) => {
    try {
        const zipCode = typeof req.query.zipCode === 'string' ? req.query.zipCode : undefined;
        const filter = { status: 'approved', $and: [PAID_OR_COMPED] };
        let origin = null;

        if (zipCode) {
            origin = /^\d{5}$/.test(zipCode) ? zipcodes.lookup(zipCode) : null;
            if (!origin) {
                return res.status(400).json({
                    success: false,
                    error: 'Enter a valid 5-digit US zip code'
                });
            }

            // Search every zip within the radius (default 25 miles, max 100)
            const miles = Math.min(Math.max(parseInt(req.query.radius, 10) || 25, 1), 100);
            const nearbyZips = zipcodes.radius(zipCode, miles);
            filter.$or = [
                { 'location.zipCode': { $in: nearbyZips } },
                { serviceArea: { $in: nearbyZips } }
            ];
        }

        if (req.query.featured === 'true') {
            filter.isFeatured = true;
        }

        const minRating = parseFloat(req.query.minRating);
        if (Number.isFinite(minRating)) {
            filter['rating.average'] = { $gte: minRating };
        }

        const detailers = await Detailer.find(filter)
            .select(`${PRIVATE_FIELDS} -reviews`)
            .sort({ isFeatured: -1, 'rating.average': -1 })
            .limit(200);

        let data = detailers;
        if (origin) {
            // Attach distance (0 if they list the searched zip as a service area), nearest first
            data = detailers
                .map(d => {
                    const o = d.toObject();
                    o.siteUrl = siteUrlFor(o.siteSlug);
                    const servesZip = (o.serviceArea || []).includes(zipCode);
                    const dist = servesZip ? 0 : zipcodes.distance(zipCode, o.location.zipCode);
                    o.distanceMiles = typeof dist === 'number' ? Math.round(dist) : null;
                    return o;
                })
                .sort((a, b) => (a.distanceMiles ?? 999) - (b.distanceMiles ?? 999));
        }

        res.json({
            success: true,
            count: data.length,
            searchedZip: origin ? { zip: zipCode, city: origin.city, state: origin.state } : undefined,
            data
        });
    } catch (error) {
        console.error('Error fetching detailers:', error);
        res.status(500).json({
            success: false,
            error: 'Server error fetching detailers'
        });
    }
});

// ---------- the signed-in detailer's own listing (must come before /:id) ----------

// @route   POST /api/detailers
// @desc    Create your listing (free). It appears in search once approved.
// @access  Private (detailer)
router.post('/', protect, authorize('detailer'), listingRules(true), validate, async (req, res) => {
    try {
        const exists = await Detailer.exists({ userId: req.user._id });
        if (exists) {
            return res.status(409).json({ success: false, error: 'You already have a listing. Edit it instead.' });
        }
        const detailer = await Detailer.create({
            ...buildListing(req.body),
            userId: req.user._id,
            status: 'pending'
        });
        res.status(201).json({ success: true, data: detailer });
    } catch (error) {
        if (error && error.code === 11000) {
            return res.status(409).json({ success: false, error: 'You already have a listing. Edit it instead.' });
        }
        console.error('Create listing error:', error);
        res.status(500).json({ success: false, error: 'Server error creating your listing' });
    }
});

// @route   GET /api/detailers/me
// @desc    Get your own listing (including its approval status)
// @access  Private (detailer)
router.get('/me', protect, authorize('detailer'), async (req, res) => {
    try {
        const detailer = await Detailer.findOne({ userId: req.user._id }).select('-billing.stripeCustomerId -billing.subscriptionId');
        if (!detailer) return res.status(404).json({ success: false, error: 'You have not created a listing yet' });
        res.json({ success: true, data: detailer });
    } catch (error) {
        console.error('Get own listing error:', error);
        res.status(500).json({ success: false, error: 'Server error fetching your listing' });
    }
});

// @route   PUT /api/detailers/me
// @desc    Update your own listing
// @access  Private (detailer)
router.put('/me', protect, authorize('detailer'), listingRules(false), validate, async (req, res) => {
    try {
        const detailer = await Detailer.findOne({ userId: req.user._id });
        if (!detailer) return res.status(404).json({ success: false, error: 'You have not created a listing yet' });
        detailer.set(buildListing(req.body, detailer));
        await detailer.save();
        res.json({ success: true, data: detailer });
    } catch (error) {
        console.error('Update listing error:', error);
        res.status(500).json({ success: false, error: 'Server error updating your listing' });
    }
});

// ---------- public detailer page ----------

// @route   GET /api/detailers/:id
// @desc    Get a single approved detailer
// @access  Public
router.get('/:id', [param('id').isMongoId().withMessage('Invalid detailer')], validate, async (req, res) => {
    try {
        const detailer = await Detailer.findOne({ _id: req.params.id, status: 'approved', $and: [PAID_OR_COMPED] })
            .select(PRIVATE_FIELDS)
            .populate('reviews.user', 'name');

        if (!detailer) {
            return res.status(404).json({
                success: false,
                error: 'Detailer not found'
            });
        }

        res.json({
            success: true,
            data: detailer
        });
    } catch (error) {
        console.error('Error fetching detailer:', error);
        res.status(500).json({
            success: false,
            error: 'Server error fetching detailer'
        });
    }
});

// @route   GET /api/detailers/:id/availability
// @desc    Get detailer availability for a date range
// @access  Public
router.get('/:id/availability', [param('id').isMongoId().withMessage('Invalid detailer')], validate, async (req, res) => {
    try {
        const { startDate, endDate } = req.query;
        const start = new Date(startDate);
        const end = endDate ? new Date(endDate) : start;

        if (!startDate || isNaN(start) || isNaN(end)) {
            return res.status(400).json({
                success: false,
                error: 'A valid start date is required'
            });
        }

        const availability = await Availability.find({
            detailer: req.params.id,
            date: { $gte: start, $lte: end }
        }).sort({ date: 1 });

        res.json({
            success: true,
            count: availability.length,
            data: availability
        });
    } catch (error) {
        console.error('Error fetching availability:', error);
        res.status(500).json({
            success: false,
            error: 'Server error fetching availability'
        });
    }
});

// @route   POST /api/detailers/:id/availability
// @desc    Set availability for a specific date
// @access  Private (that detailer, or admin)
router.post(
    '/:id/availability',
    protect,
    authorize('detailer', 'admin'),
    [param('id').isMongoId().withMessage('Invalid detailer'), body('date').isISO8601().withMessage('Enter a valid date')],
    validate,
    ownsDetailer,
    async (req, res) => {
        try {
            const { date, timeSlots, isBlocked, blockReason } = req.body;

            // Check if availability already exists for this date
            let availability = await Availability.findOne({
                detailer: req.params.id,
                date: new Date(date)
            });

            if (availability) {
                availability.timeSlots = timeSlots || availability.timeSlots;
                availability.isBlocked = isBlocked !== undefined ? !!isBlocked : availability.isBlocked;
                availability.blockReason = blockReason || availability.blockReason;
            } else {
                availability = new Availability({
                    detailer: req.params.id,
                    date: new Date(date),
                    timeSlots: timeSlots || Availability.generateDefaultSlots(),
                    isBlocked: !!isBlocked,
                    blockReason
                });
            }

            await availability.save();

            res.json({
                success: true,
                data: availability
            });
        } catch (error) {
            console.error('Error setting availability:', error);
            res.status(500).json({
                success: false,
                error: 'Server error setting availability'
            });
        }
    }
);

// @route   POST /api/detailers/:id/reviews
// @desc    Review a detailer you have had a completed booking with
// @access  Private (customer)
router.post(
    '/:id/reviews',
    protect,
    authorize('customer'),
    [
        param('id').isMongoId().withMessage('Invalid detailer'),
        body('rating').isInt({ min: 1, max: 5 }).withMessage('Choose a rating from 1 to 5').toInt(),
        body('comment').optional().isString().trim().isLength({ max: 1000 }).withMessage('Keep your review under 1,000 characters')
    ],
    validate,
    async (req, res) => {
        try {
            const detailer = await Detailer.findOne({ _id: req.params.id, status: 'approved', $and: [PAID_OR_COMPED] });
            if (!detailer) {
                return res.status(404).json({ success: false, error: 'Detailer not found' });
            }

            const completed = await Booking.exists({
                customer: req.user._id,
                detailer: detailer._id,
                status: 'completed'
            });
            if (!completed) {
                return res.status(403).json({
                    success: false,
                    error: 'You can review a detailer after a completed booking with them'
                });
            }

            if (detailer.reviews.some(r => String(r.user) === String(req.user._id))) {
                return res.status(409).json({ success: false, error: 'You have already reviewed this detailer' });
            }

            detailer.reviews.push({
                user: req.user._id,
                rating: req.body.rating,
                comment: req.body.comment
            });
            detailer.updateRating();
            await detailer.save();

            res.status(201).json({
                success: true,
                rating: detailer.rating
            });
        } catch (error) {
            console.error('Error adding review:', error);
            res.status(500).json({
                success: false,
                error: 'Server error adding review'
            });
        }
    }
);

module.exports = router;
