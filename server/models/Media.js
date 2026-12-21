const mongoose = require('mongoose');

// Uploaded images (logos, photos). Stored in MongoDB so no extra storage service is needed.
const mediaSchema = new mongoose.Schema({
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    contentType: { type: String, enum: ['image/png', 'image/jpeg', 'image/webp'], required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Media', mediaSchema);
