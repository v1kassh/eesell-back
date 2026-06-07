const mongoose = require('mongoose');

const otpSchema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
        index: true
    },
    otp: {
        type: String,
        required: true
    },
    type: {
        type: String,
        enum: ['registration', 'password_reset'],
        default: 'registration'
    },
    createdAt: {
        type: Date,
        default: Date.now,
        index: { expires: 600 } // Auto-delete after 10 minutes
    }
});

module.exports = mongoose.model('OTP', otpSchema);
