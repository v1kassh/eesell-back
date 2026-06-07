const mongoose = require('mongoose');

const productSchema = new mongoose.Schema({
    title: { type: String, required: true },
    author: { type: String }, // NEW: Display name of the author
    authorEligibility: { type: String }, // NEW: Why the author is qualified to write this (e.g. "Founder of X")
    description: { type: String, required: true },
    price: { type: Number, required: true }, // Current active price
    originalPrice: { type: Number }, // Current active original price
    category: { type: String },
    coverImage: { type: String },
    filePath: { type: String },
    // Admin Review Metrics
    qualityScore: { type: Number, default: 0 }, // 0 to 10
    authorityScore: { type: Number, default: 0 }, // 0 to 10
    trustScore: { type: Number, default: 0 }, // Derived: (Q + A) / 2
    visibilityWeightage: { type: Number, default: 0 }, // 0 to 100
    views: { type: Number, default: 0 },
    averageRating: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // Linked seller
    isApproved: { type: Boolean, default: false }, // Updated default to false for review flow
    isPublished: { type: Boolean, default: true }, // Controlled by seller/admin/debt system
    // Staged updates for the 5-min sync logic
    stagedData: { type: Object, default: null },
    nextUpdateAt: { type: Date, default: null },
    // Examination Logic
    examActive: { type: Boolean, default: false },
    examQuestions: [
        {
            question: { type: String },
            options: [{ type: String }],
            correctOption: { type: Number } // Index: 0, 1, 2, 3
        }
    ],
    examPassScore: { type: Number, default: 80 } // Accuracy % needed for refund
}, { timestamps: true });

module.exports = mongoose.model('Product', productSchema);
