const express = require('express');
const router = express.Router();
const Analytics = require('../models/Analytics');
const Product = require('../models/Product');
const DailyMetric = require('../models/DailyMetric');

// Increment a specific analytics counter
router.post('/track', async (req, res) => {
    const { event, productId, referrer } = req.body;
    try {
        const allowedEvents = ['pageViews', 'buyClicks', 'failedPayments'];
        const today = new Date().toISOString().split('T')[0];

        // 1. Static global and daily counters
        if (allowedEvents.includes(event)) {
             // Global counters
             await Analytics.findOneAndUpdate({}, { $inc: { [event]: 1 }, lastUpdated: Date.now() }, { upsert: true, new: true });
             
             // Daily stats for chart
             if (event === 'pageViews' || event === 'buyClicks' || event === 'failedPayments') {
                 await DailyMetric.findOneAndUpdate({ date: today }, { $inc: { [event]: 1 } }, { upsert: true, new: true });
             }
        }

        // 2. Product-specific book view tracking
        if (event === 'pageViews' && productId) {
            await Product.findByIdAndUpdate(productId, { $inc: { views: 1 } });
        }

        // 3. Source tracking (Referrer)
        if (referrer && referrer !== 'direct') {
            const domain = referrer.replace(/https?:\/\//, '').split('/')[0];
            const updateKey = `sources.${domain.replace(/\./g, '_')}`; // MongoDB doesn't like dots in keys
            await Analytics.findOneAndUpdate({}, { $inc: { [updateKey]: 1 } }, { upsert: true });
        } else if (referrer === 'direct') {
            await Analytics.findOneAndUpdate({}, { $inc: { 'sources.direct': 1 } }, { upsert: true });
        }
        
        res.json({ success: true });
    } catch (err) {
        // Log to console only in non-production, otherwise fail silently to not interrupt user flow
        if (process.env.NODE_ENV !== 'production' && err.name !== 'MongoNetworkError') {
            console.warn('Analytics track warning:', err.message);
        }
        // Always respond success to prevent client-side interruptions
        res.json({ success: true, tracking: 'failed_gracefully' });
    }
});

// Get global analytics overview
router.get('/overview', async (req, res) => {
    try {
        let analytics = await Analytics.findOne({});
        if (!analytics) {
            // Initialise with zeros if no data exists yet
            analytics = new Analytics({
                pageViews: 0,
                buyClicks: 0,
                failedPayments: 0,
                totalRevenue: 0,
                totalPlatformProfit: 0,
                sources: new Map()
            });
            await analytics.save();
        }
        res.json(analytics);
    } catch (err) {
        res.status(500).json({ message: 'Error fetching analytics', error: err.message });
    }
});

module.exports = router;
