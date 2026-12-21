const mongoose = require('mongoose');

// One click on a tracked link (email or standalone). No IP address or browser details are stored.
const clickSchema = new mongoose.Schema({
    detailer: { type: mongoose.Schema.Types.ObjectId, ref: 'Detailer', required: true, index: true },
    campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', index: true },
    link: { type: mongoose.Schema.Types.ObjectId, ref: 'TrackedLink', index: true },
    contact: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact' },
    index: Number, // which link in the campaign (0 = button)
    at: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Click', clickSchema);
