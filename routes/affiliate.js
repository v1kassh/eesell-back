const express = require('express');
const router = express.Router();
const AffiliateLink = require('../models/AffiliateLink');

// Track and Redirect
router.get('/track/:code', async (req, res) => {
    try {
        const { code } = req.params;
        const link = await AffiliateLink.findOne({ code });
        
        if (!link) {
            return res.status(404).send('Invalid Referral Code');
        }

        // Increment Clicks
        link.clicks += 1;
        await link.save();

        // Redirect to product page with ref attached for client-side persistence
        const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';
        res.redirect(`${clientUrl}/product/${link.product}?ref=${code}`);
    } catch (err) {
        res.status(500).send('Tracking error');
    }
});

module.exports = router;
