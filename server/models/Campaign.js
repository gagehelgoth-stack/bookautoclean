const mongoose = require('mongoose');
const { Schema } = mongoose;

// One email blast. Link 0 is the button; links 1-3 are extra links. Every link is tracked.
const campaignSchema = new Schema({
    detailer: { type: Schema.Types.ObjectId, ref: 'Detailer', required: true, index: true },
    name: { type: String, trim: true, maxlength: 80, required: true },
    template: { type: String, default: 'special-offer' },
    subject: { type: String, trim: true, maxlength: 150, required: true },
    body: { type: String, maxlength: 3000, required: true },
    buttonLabel: { type: String, maxlength: 30, default: '' },
    buttonUrl: { type: String, maxlength: 300, default: '' },
    extraLinks: [{ _id: false, label: { type: String, maxlength: 40 }, url: { type: String, maxlength: 300 } }],
    status: { type: String, enum: ['draft', 'sending', 'sent', 'failed'], default: 'draft' },
    recipientCount: { type: Number, default: 0 },
    sentCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    sentAt: Date,
    // While a server is working on this email it holds a short lease; if the server stops, the lease runs out
    // and the next sweep picks the send up again.
    leaseUntil: Date
}, { timestamps: true });

module.exports = mongoose.model('Campaign', campaignSchema);
