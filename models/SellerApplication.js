const mongoose = require('mongoose');

const sellerApplicationSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    fullName: { type: String, required: true },
    dob: { type: Date, required: true },
    phone: { type: String, required: true },
    email: { type: String, required: true },
    address: { type: String, required: true },
    bankDetails: {
        accountNumber: { type: String, required: true },
        ifscCode: { type: String, required: true },
        accountHolderName: { type: String, required: true }
    },
    profilePhoto: { type: String, required: true },
    governmentId: {
        type: { type: String, required: true },
        number: { type: String, required: true },
        image: { type: String, required: true }
    },
    status: { type: String, enum: ['submitted', 'under_review', 'approved', 'rejected'], default: 'submitted' },
    adminFeedback: { type: String },
    timeline: [
        {
            status: String,
            timestamp: { type: Date, default: Date.now },
            note: String
        }
    ]
}, { timestamps: true });

module.exports = mongoose.model('SellerApplication', sellerApplicationSchema);
