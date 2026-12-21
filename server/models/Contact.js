const mongoose = require('mongoose');

// A customer belonging to ONE detailer. Detailers only ever see their own contacts.
const contactSchema = new mongoose.Schema({
    detailer: { type: mongoose.Schema.Types.ObjectId, ref: 'Detailer', required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    name: { type: String, trim: true, maxlength: 100, default: '' },
    phone: { type: String, trim: true, maxlength: 30, default: '' },
    source: { type: String, enum: ['booking', 'manual', 'import'], default: 'manual' },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    unsubscribed: { type: Boolean, default: false },
    unsubscribedAt: Date,
    createdAt: { type: Date, default: Date.now }
});
contactSchema.index({ detailer: 1, email: 1 }, { unique: true });

module.exports = mongoose.model('Contact', contactSchema);
