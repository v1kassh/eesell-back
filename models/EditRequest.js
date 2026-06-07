const mongoose = require('mongoose');

const editRequestSchema = new mongoose.Schema({
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    changeDescription: { type: String, required: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    adminFeedback: { type: String },
    requestedChanges: {
        title: String,
        description: String,
        category: String,
        price: Number,
        originalPrice: Number
    }
}, { timestamps: true });

// Ensure only one edit request per product per day (rate limiting)
editRequestSchema.index({ product: 1, createdAt: -1 });

module.exports = mongoose.model('EditRequest', editRequestSchema);
