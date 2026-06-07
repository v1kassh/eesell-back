const mongoose = require('mongoose');

const payoutSchema = new mongoose.Schema({
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    earnings: { type: Number, required: true },
    platformCharges: { type: Number, required: true }, // Commission % or amount
    onboardingFeeDeduction: { type: Number, default: 0 },
    netPayout: { type: Number, required: true },
    type: { type: String, enum: ['withdrawal', 'auto_deduction'], default: 'withdrawal' },
    status: { type: String, enum: ['pending', 'processing', 'completed', 'failed'], default: 'pending' },
    adminConfirmed: { type: Boolean, default: false },
    auditLog: [
        {
            action: String,
            timestamp: { type: Date, default: Date.now },
            user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
            details: String
        }
    ]
}, { timestamps: true });

module.exports = mongoose.model('Payout', payoutSchema);
