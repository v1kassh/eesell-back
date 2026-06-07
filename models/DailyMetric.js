const mongoose = require('mongoose');

const dailyMetricSchema = new mongoose.Schema({
    date: { type: String, required: true, unique: true }, // Format: YYYY-MM-DD
    pageViews: { type: Number, default: 0 },
    buyClicks: { type: Number, default: 0 },
    revenue: { type: Number, default: 0 },
    orders: { type: Number, default: 0 },
    failedPayments: { type: Number, default: 0 }
}, { timestamps: true });

module.exports = mongoose.model('DailyMetric', dailyMetricSchema);
