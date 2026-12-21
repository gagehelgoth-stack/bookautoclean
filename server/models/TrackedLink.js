const mongoose = require('mongoose');

// A short link a detailer makes for their own marketing (Instagram bio, flyer, QR code...)
const trackedLinkSchema = new mongoose.Schema({
    detailer: { type: mongoose.Schema.Types.ObjectId, ref: 'Detailer', required: true, index: true },
    name: { type: String, trim: true, maxlength: 60, required: true },
    url: { type: String, maxlength: 300, required: true },
    code: { type: String, required: true, unique: true },
    createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('TrackedLink', trackedLinkSchema);
