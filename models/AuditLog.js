const mongoose = require('mongoose');

const AuditLogSchema = new mongoose.Schema({
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { 
        type: String, 
        required: true, 
        enum: [
            'edit_request', 'edit_approval', 'edit_rejection', 
            'payout_request', 'payout_completion', 'payout_completed',
            'directive_sent', 'directive_acknowledged', 
            'onboarding_paid', 'kyc_approval', 'kyc_rejection',
            'account_frozen', 'account_active', 'affiliate_link_created',
            'broadcast_mail', 'fee_adjusted'
        ] 
    },
    title: { type: String, required: true },
    description: { type: String },
    metadata: { type: Object }, // Flexible field for IDs, old/new values, etc.
    severity: { type: String, enum: ['info', 'success', 'warning', 'critical'], default: 'info' },
    createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('AuditLog', AuditLogSchema);
