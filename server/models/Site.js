const mongoose = require('mongoose');

const { Schema } = mongoose;

// A detailer's Book Auto Clean website. Services, business name and location come from their
// Detailer listing so there is one source of truth; everything else lives here.
const siteSchema = new Schema({
    detailer: { type: Schema.Types.ObjectId, ref: 'Detailer', required: true, unique: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    template: { type: String, enum: ['essential', 'pro', 'luxury'], default: 'essential' },
    theme: {
        primary: { type: String, default: '' },   // '' = use the template default
        accent: { type: String, default: '' },
        font: { type: String, enum: ['modern', 'classic', 'bold'], default: 'modern' }
    },
    logo: { type: Schema.Types.ObjectId, ref: 'Media' },
    heroImage: { type: Schema.Types.ObjectId, ref: 'Media' },
    gallery: [{ type: Schema.Types.ObjectId, ref: 'Media' }],

    headline: { type: String, maxlength: 90, default: '' },
    tagline: { type: String, maxlength: 200, default: '' },
    about: { type: String, maxlength: 2000, default: '' },
    ctaLabel: { type: String, maxlength: 30, default: 'Call to book' },

    highlights: {
        yearsInBusiness: { type: Number, min: 0, max: 80 },
        licensed: { type: Boolean, default: false },
        insured: { type: Boolean, default: false },
        mobileService: { type: Boolean, default: false },
        shopLocation: { type: Boolean, default: false },
        satisfactionGuarantee: { type: Boolean, default: false },
        ecoFriendly: { type: Boolean, default: false },
        certifications: [{ type: String, maxlength: 60 }]
    },

    contact: {
        phone: { type: String, maxlength: 25, default: '' },
        email: { type: String, maxlength: 120, default: '' },
        showPhone: { type: Boolean, default: true },
        showEmail: { type: Boolean, default: false }
    },

    // Mobile-money handles. Customers pay the detailer directly; Book Auto Clean never sees these payments.
    payments: [{
        _id: false,
        type: { type: String, enum: ['cashapp', 'venmo', 'paypal', 'zelle', 'applecash', 'googlepay', 'chime', 'cash', 'check', 'other'], required: true },
        handle: { type: String, maxlength: 80, default: '' }
    }],

    socials: {
        facebook: String, instagram: String, tiktok: String, youtube: String,
        x: String, google: String, yelp: String, nextdoor: String, linkedin: String
    },
    links: [{ _id: false, label: { type: String, maxlength: 40 }, url: { type: String, maxlength: 300 } }],

    hours: [{ _id: false, day: String, closed: Boolean, start: String, end: String }],
    hoursNote: { type: String, maxlength: 120, default: '' },

    // Testimonials the detailer adds themselves. They are labelled as such on the page.
    testimonials: [{ _id: false, name: { type: String, maxlength: 60 }, text: { type: String, maxlength: 500 }, rating: { type: Number, min: 1, max: 5 } }],
    faqs: [{ _id: false, q: { type: String, maxlength: 150 }, a: { type: String, maxlength: 600 } }],
    customSections: [{ _id: false, title: { type: String, maxlength: 60 }, body: { type: String, maxlength: 1500 } }],

    sections: {
        services: { type: Boolean, default: true },
        about: { type: Boolean, default: true },
        gallery: { type: Boolean, default: true },
        testimonials: { type: Boolean, default: true },
        faq: { type: Boolean, default: true },
        area: { type: Boolean, default: true },
        hours: { type: Boolean, default: true },
        payments: { type: Boolean, default: true },
        socials: { type: Boolean, default: true }
    },

    seo: { title: { type: String, maxlength: 70, default: '' }, description: { type: String, maxlength: 160, default: '' } },

    termsAcceptedAt: Date,
    published: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model('Site', siteSchema);
