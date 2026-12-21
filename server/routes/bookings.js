const express = require('express');
const { body, param, query } = require('express-validator');
const router = express.Router();
const { Booking, Detailer, Availability, Contact } = require('../models');
const { protect, authorize } = require('../middleware/auth');
const validate = require('../middleware/validate');

// Every booking route needs a signed-in user
router.use(protect);

const STATUSES = ['pending', 'confirmed', 'in-progress', 'completed', 'cancelled', 'no-show'];
const DETAILER_STATUSES = ['confirmed', 'in-progress', 'completed', 'cancelled', 'no-show'];

// The detailer record belonging to the signed-in detailer account
async function myDetailerId(user) {
    const d = await Detailer.findOne({ userId: user._id }).select('_id');
    return d ? d._id : null;
}

// Loads the booking and checks the signed-in user is the customer, the detailer, or an admin.
// Sets req.booking and req.role ('customer' | 'detailer' | 'admin').
async function loadBooking(req, res, next) {
    try {
        const booking = await Booking.findById(req.params.id);
        if (!booking) return res.status(404).json({ success: false, error: 'Booking not found' });

        if (req.user.role === 'admin') {
            req.bookingRole = 'admin';
        } else if (String(booking.customer) === String(req.user._id)) {
            req.bookingRole = 'customer';
        } else if (req.user.role === 'detailer' && String(booking.detailer) === String(await myDetailerId(req.user))) {
            req.bookingRole = 'detailer';
        } else {
            // Same answer as "not found" so booking ids can't be probed
            return res.status(404).json({ success: false, error: 'Booking not found' });
        }
        req.booking = booking;
        next();
    } catch (error) {
        console.error('Load booking error:', error);
        res.status(500).json({ success: false, error: 'Server error' });
    }
}

// @route   GET /api/bookings
// @desc    List your bookings (customers see theirs, detailers see theirs, admins see all)
// @access  Private
router.get(
    '/',
    [query('status').optional().isIn(STATUSES).withMessage('Invalid status'), query('date').optional().isISO8601().withMessage('Invalid date')],
    validate,
    async (req, res) => {
        try {
            const filter = {};
            if (req.user.role === 'customer') {
                filter.customer = req.user._id;
            } else if (req.user.role === 'detailer') {
                const id = await myDetailerId(req.user);
                if (!id) return res.json({ success: true, count: 0, data: [] });
                filter.detailer = id;
            }
            if (req.query.status) filter.status = req.query.status;
            if (req.query.date) {
                const startDate = new Date(req.query.date);
                const endDate = new Date(startDate);
                endDate.setDate(endDate.getDate() + 1);
                filter.appointmentDate = { $gte: startDate, $lt: endDate };
            }

            const bookings = await Booking.find(filter)
                .populate('customer', 'name email phone')
                .populate('detailer', 'businessName rating location.city location.state')
                .sort({ appointmentDate: 1 })
                .limit(500);

            res.json({ success: true, count: bookings.length, data: bookings });
        } catch (error) {
            console.error('Error fetching bookings:', error);
            res.status(500).json({ success: false, error: 'Server error fetching bookings' });
        }
    }
);

// @route   POST /api/bookings
// @desc    Create a new booking. The price always comes from the detailer's listing.
// @access  Private (customer)
router.post(
    '/',
    authorize('customer'),
    [
        body('detailer').isMongoId().withMessage('Choose a detailer'),
        body('service.name').isString().trim().notEmpty().withMessage('Choose a service'),
        body('appointmentDate').isISO8601().withMessage('Choose a date'),
        body('timeSlot.start').matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Choose a start time'),
        body('timeSlot.end').matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Choose an end time'),
        body('location.type').optional().isIn(['mobile', 'shop']).withMessage('Choose mobile or shop'),
        body('paymentMethod').isIn(['paypal', 'venmo', 'cashapp', 'zelle', 'applecash', 'googlepay', 'chime', 'cash', 'check', 'other']).withMessage('Choose a payment method')
    ],
    validate,
    async (req, res) => {
        try {
            const { detailer: detailerId, service, appointmentDate, timeSlot, location, vehicleInfo, paymentMethod } = req.body;

            const detailer = await Detailer.findOne({ _id: detailerId, status: 'approved' });
            if (!detailer) {
                return res.status(404).json({ success: false, error: 'Detailer not found' });
            }

            // Look the service up on the detailer's listing so customers cannot set their own price
            const listed = detailer.services.find(s => s.name === service.name);
            if (!listed) {
                return res.status(400).json({ success: false, error: 'That service is not offered by this detailer' });
            }

            // Check if time slot is available
            const availability = await Availability.findOne({
                detailer: detailer._id,
                date: new Date(appointmentDate)
            });

            if (!availability || !availability.isSlotAvailable(timeSlot.start)) {
                return res.status(400).json({
                    success: false,
                    error: 'Selected time slot is not available'
                });
            }

            const booking = new Booking({
                customer: req.user._id,
                detailer: detailer._id,
                service: {
                    name: listed.name,
                    description: listed.description,
                    price: listed.price,
                    duration: listed.duration
                },
                appointmentDate,
                timeSlot: { start: timeSlot.start, end: timeSlot.end },
                location,
                vehicleInfo,
                payment: {
                    method: paymentMethod,
                    amount: listed.price
                }
            });

            await booking.save();

            availability.bookSlot(timeSlot.start, booking._id);
            await availability.save();

            await Detailer.findByIdAndUpdate(detailer._id, { $inc: { totalBookings: 1 } });

            // Add the customer to this detailer's customer list (never overwrites, never undoes an unsubscribe)
            Promise.resolve(Contact.updateOne(
                { detailer: detailer._id, email: req.user.email.toLowerCase() },
                { $setOnInsert: { name: req.user.name, phone: req.user.phone || '', source: 'booking', user: req.user._id } },
                { upsert: true }
            )).catch(e => console.error('Contact upsert failed:', e.message));

            res.status(201).json({ success: true, data: booking });
        } catch (error) {
            console.error('Error creating booking:', error);
            res.status(500).json({ success: false, error: 'Server error creating booking' });
        }
    }
);

// @route   GET /api/bookings/:id
// @desc    Get one of your bookings
// @access  Private
router.get('/:id', [param('id').isMongoId().withMessage('Invalid booking')], validate, loadBooking, async (req, res) => {
    try {
        await req.booking.populate([
            { path: 'customer', select: 'name email phone' },
            { path: 'detailer', select: 'businessName rating location.city location.state website' }
        ]);
        res.json({ success: true, data: req.booking });
    } catch (error) {
        console.error('Error fetching booking:', error);
        res.status(500).json({ success: false, error: 'Server error fetching booking' });
    }
});

// @route   PUT /api/bookings/:id
// @desc    Update a booking's status or add notes. Customers can only cancel.
// @access  Private (customer, that detailer, or admin)
router.put(
    '/:id',
    [
        param('id').isMongoId().withMessage('Invalid booking'),
        body('status').optional().isIn(STATUSES).withMessage('Invalid status'),
        body('notes').optional().isString().trim().isLength({ max: 1000 }).withMessage('Keep notes under 1,000 characters')
    ],
    validate,
    loadBooking,
    async (req, res) => {
        try {
            const { status, notes } = req.body;
            const booking = req.booking;

            if (status) {
                if (req.bookingRole === 'customer' && status !== 'cancelled') {
                    return res.status(403).json({ success: false, error: 'Customers can only cancel a booking' });
                }
                if (req.bookingRole === 'detailer' && !DETAILER_STATUSES.includes(status)) {
                    return res.status(403).json({ success: false, error: 'You cannot set that status' });
                }
                booking.status = status;
            }
            if (notes !== undefined && req.bookingRole !== 'admin') {
                booking.notes = { ...(booking.notes ? booking.notes.toObject() : {}), [req.bookingRole]: notes };
            }

            await booking.save();
            res.json({ success: true, data: booking });
        } catch (error) {
            console.error('Error updating booking:', error);
            res.status(500).json({ success: false, error: 'Server error updating booking' });
        }
    }
);

// @route   DELETE /api/bookings/:id
// @desc    Cancel a booking and free its time slot
// @access  Private (customer, that detailer, or admin)
router.delete('/:id', [param('id').isMongoId().withMessage('Invalid booking')], validate, loadBooking, async (req, res) => {
    try {
        const booking = req.booking;

        const availability = await Availability.findOne({
            detailer: booking.detailer,
            date: booking.appointmentDate
        });

        if (availability) {
            availability.cancelSlot(booking.timeSlot.start);
            await availability.save();
        }

        booking.status = 'cancelled';
        await booking.save();

        res.json({ success: true, message: 'Booking cancelled successfully' });
    } catch (error) {
        console.error('Error cancelling booking:', error);
        res.status(500).json({ success: false, error: 'Server error cancelling booking' });
    }
});

module.exports = router;
