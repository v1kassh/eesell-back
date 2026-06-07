const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    amount: { type: Number, required: true },
    couponCode: { type: String },
    discountAmount: { type: Number, default: 0 },
    
    // Financial Breakdown
    platformEarnings: { type: Number, default: 0 },
    sellerEarnings: { type: Number, default: 0 },
    commissionRate: { type: Number, default: 0 },
    
    // Strategy Logic
    purchaseType: { type: String, enum: ['pdf', 'subscription'], default: 'pdf' },
    examStatus: { type: String, enum: ['none', 'pending', 'passed', 'failed', 'completed'], default: 'none' },
    examResult: { type: Number, default: 0 }, // Score %
    examDate: { type: Date },
    refundStatus: { type: String, enum: ['none', 'pending', 'processed', 'completed', 'failed', 'manual_pending'], default: 'none' },
    refundAmount: { type: Number, default: 0 },
    refundId: { type: String },
    refundError: { type: String },
    
    // User Rating & Review
    rating: { type: Number, default: 0 }, // 0 means unrated
    reviewText: { type: String },

    status: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending' },
    paymentId: { type: String },
    invoicePath: { type: String },
    referralCode: { type: String, trim: true },
}, { timestamps: true });

module.exports = mongoose.model('Order', orderSchema);
