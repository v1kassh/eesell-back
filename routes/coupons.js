const express = require('express');
const router = express.Router();
const Coupon = require('../models/Coupon');
const { verifyToken } = require('../middleware/auth');

// Validate Coupon
router.post('/validate', verifyToken, async (req, res) => {
    const { code, productId } = req.body;
    try {
        const coupon = await Coupon.findOne({ code, isActive: true });
        
        if (!coupon) {
            return res.status(404).json({ error: 'Invalid or Expired Coupon' });
        }

        // Check if applicable to this product
        if (!coupon.applyToAll) {
            if (!productId || !coupon.applicableProducts.includes(productId)) {
                return res.status(400).json({ error: 'Invalid or Expired Coupon' });
            }
        }

        // Check expiry
        if (new Date() > new Date(coupon.expiryDate)) {
            return res.status(400).json({ error: 'Invalid or Expired Coupon' });
        }

        // Check usage limit
        if (coupon.usedCount >= coupon.usageLimit) {
            return res.status(400).json({ error: 'Invalid or Expired Coupon' });
        }

        res.json({
            code: coupon.code,
            type: coupon.type,
            value: coupon.value
        });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

module.exports = router;
