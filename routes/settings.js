const express = require('express');
const router = express.Router();
const Setting = require('../models/Setting');
const { verifyToken, isAdmin } = require('../middleware/auth');

// @desc    Get setting by key
// @route   GET /api/settings/:key
// @access  Public
router.get('/:key', async (req, res) => {
    try {
        const setting = await Setting.findOne({ key: req.params.key });
        if (setting) {
            res.json(setting);
        } else {
            // High-fidelity defaults for critical pages
            let defaultValue = 'Configurable content...';
            if (req.params.key === 'start_sell_title') defaultValue = 'Earn for free by sharing your knowledge.';
            if (req.params.key === 'start_sell_subtitle') defaultValue = 'Join 1000+ authors selling their ebooks and courses on Eesell. We handle payments, security, and distribution.';
            if (req.params.key === 'start_sell_learn_more') defaultValue = ''; // Empty by default
            if (req.params.key === 'payout_delay_days') defaultValue = '15';
            if (req.params.key === 'payment_handling_charge_percent') defaultValue = '5';
            
            res.json({ key: req.params.key, value: defaultValue });
        }
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// @desc    Update setting
// @route   PUT /api/settings/:key
// @access  Private/Admin
router.put('/:key', verifyToken, isAdmin, async (req, res) => {
    try {
        const { value } = req.body;
        const setting = await Setting.findOneAndUpdate(
            { key: req.params.key },
            { value },
            { upsert: true, new: true }
        );
        res.json(setting);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

module.exports = router;
