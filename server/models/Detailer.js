const mongoose = require('mongoose');

const detailerSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        unique: true // one listing per detailer account
    },
    businessName: {
        type: String,
        required: [true, 'Please provide a business name'],
        trim: true
    },
    bio: {
        type: String,
        maxlength: 500
    },
    // The detailer's own website (customers are sent here from their listing)
    website: {
        type: String,
        trim: true,
        maxlength: 300
    },
    // New listings wait for admin approval before they appear in search
    status: {
        type: String,
        enum: ['pending', 'approved', 'suspended'],
        default: 'pending',
        index: true
    },
    experience: {
        type: Number, // Years of experience
        min: 0
    },
    specialty: {
        type: [String],
        default: []
    },
    location: {
        address: String,
        city: String,
        state: String,
        zipCode: {
            type: String,
            required: [true, 'Please provide a zip code'],
            index: true
        },
        latitude: Number,
        longitude: Number
    },
    serviceArea: {
        type: [String], // Array of zip codes they serve
        default: []
    },
    rating: {
        average: {
            type: Number,
            default: 5.0,
            min: 0,
            max: 5
        },
        count: {
            type: Number,
            default: 0
        }
    },
    reviews: [{
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },
        rating: {
            type: Number,
            min: 1,
            max: 5
        },
        comment: String,
        createdAt: {
            type: Date,
            default: Date.now
        }
    }],
    pricing: {
        basic: Number,
        standard: Number,
        premium: Number,
        custom: [{
            name: String,
            price: Number,
            description: String
        }]
    },
    services: [{
        name: String,
        description: String,
        duration: Number, // in minutes
        price: Number
    }],
    availability: {
        // Default hours for each day of the week
        monday: { start: String, end: String, available: Boolean },
        tuesday: { start: String, end: String, available: Boolean },
        wednesday: { start: String, end: String, available: Boolean },
        thursday: { start: String, end: String, available: Boolean },
        friday: { start: String, end: String, available: Boolean },
        saturday: { start: String, end: String, available: Boolean },
        sunday: { start: String, end: String, available: Boolean }
    },
    // Billing for the listing ($3/month) and the website builder ($20 one time).
    // Card details are handled by Stripe only; we store ids and status.
    billing: {
        stripeCustomerId: String,
        subscriptionId: String,
        subscriptionStatus: { type: String, default: 'none' }, // none, active, trialing, past_due, canceled, ...
        currentPeriodEnd: Date,
        cancelAtPeriodEnd: { type: Boolean, default: false },
        // A pause starts when the month already paid for ends, and billing restarts on pauseResumesAt
        pauseStartsAt: Date,
        pauseResumesAt: Date,
        builderPaidAt: Date,
        // Total paid for the website. Publishing needs this to cover the chosen template's price.
        builderPaidCents: { type: Number, default: 0 },
        // Set by the site owner (admin) for free listings, such as Detail Cartel
        comped: { type: Boolean, default: false }
    },
    // Needed to send email: the law requires a real mailing address in every marketing email
    emailSettings: {
        mailingAddress: { type: String, trim: true, maxlength: 200, default: '' },
        replyTo: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' }
    },
    // Set while the detailer has a published Book Auto Clean website
    siteSlug: { type: String, trim: true },
    isVerified: {
        type: Boolean,
        default: false
    },
    isFeatured: {
        type: Boolean,
        default: false
    },
    totalBookings: {
        type: Number,
        default: 0
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
}, {
    timestamps: true
});

// Calculate and update average rating
detailerSchema.methods.updateRating = function() {
    if (this.reviews.length === 0) {
        this.rating.average = 5.0;
        this.rating.count = 0;
        return;
    }

    const sum = this.reviews.reduce((acc, review) => acc + review.rating, 0);
    this.rating.average = (sum / this.reviews.length).toFixed(1);
    this.rating.count = this.reviews.length;
};

const Detailer = mongoose.model('Detailer', detailerSchema);

module.exports = Detailer;
