const mongoose = require('mongoose');

const analyticsSchema = new mongoose.Schema({
    pageViews: { type: Number, default: 0 },
    buyClicks: { type: Number, default: 0 },
    failedPayments: { type: Number, default: 0 },
    totalRevenue: { type: Number, default: 0 },
    totalPlatformProfit: { type: Number, default: 0 },
    sources: { type: Object, default: {} },
    lastUpdated: { type: Date, default: Date.now }
}, { timestamps: true });

// We only ever need one document in this collection
module.exports = mongoose.model('Analytics', analyticsSchema);
