const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // If null, message is "Broadcast" to all sellers
    targetSeller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // Explicit seller link
    topic: { type: String, required: true },
    content: { type: String, required: true },
    type: { type: String, enum: ['direct', 'broadcast', 'warning'], default: 'direct' },
    isAcknowledged: { type: Boolean, default: false },
    acknowledgedAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('Message', messageSchema);
