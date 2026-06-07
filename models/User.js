const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String }, 
    googleId: { type: String, unique: true, sparse: true },
    role: { type: String, enum: ['user', 'admin', 'seller'], default: 'user' },
    isVerifiedSeller: { type: Boolean, default: false },
    sellerApplicationStatus: { type: String, enum: ['none', 'submitted', 'under_review', 'approved', 'rejected'], default: 'none' },
    hasSeenSellPopup: { type: Boolean, default: false },
    isFrozen: { type: Boolean, default: false },
    frozenMessage: { type: String, default: 'Your account has been temporarily suspended. Please contact support for more information.' },
    
    // --- Advanced Seller Onboarding & Debt Management ---
    onboardingFeePaid: { type: Boolean, default: false },
    onboardingFeeMethod: { type: String, enum: ['upfront', 'deduct_from_revenue', 'none'], default: 'none' },
    onboardingFeeAmount: { type: Number, default: 0 }, // Total target fee
    onboardingFeeDeducted: { type: Number, default: 0 }, // Amount already collected from sales
    sellerRegistrationDate: { type: Date },
    
    // Warning & Enforcement Tracking
    lastWarningDate: { type: Date },
    warningType: { type: String, enum: ['none', 'payment_pending', 'dashboard_restricted', 'delisting_imminent'], default: 'none' },
    isDashboardRestricted: { type: Boolean, default: false },
    lostListingsDueToDebt: { type: Boolean, default: false }

}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
