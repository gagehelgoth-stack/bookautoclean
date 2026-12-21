const mongoose = require('mongoose');

// One row per customer per email blast. This is what makes sending safe to interrupt and resume:
// each person is marked sent exactly once, so a restart never skips or repeats anyone.
const recipientSchema = new mongoose.Schema({
    campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    contact: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true },
    email: { type: String, required: true },
    name: { type: String, default: '' },
    status: { type: String, enum: ['pending', 'sent', 'failed', 'skipped'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    sentAt: Date
});
recipientSchema.index({ campaign: 1, contact: 1 }, { unique: true });
recipientSchema.index({ campaign: 1, status: 1 });

module.exports = mongoose.model('CampaignRecipient', recipientSchema);
