const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const Setting = require('../models/Setting');

// Helper to calculate PDF price based on global markup percentage
const applyPdfPricing = async (productOrArray) => {
    const markupSetting = await Setting.findOne({ key: 'pdf_markup_percent' });
    const markupPercent = markupSetting ? parseFloat(markupSetting.value) : 20; // Default 20%
    
    const calculate = (p) => {
        const obj = p.toObject ? p.toObject() : p;
        // PDF Price = Base Price + (Base Price * Markup %)
        obj.pdfPrice = Math.round(obj.price * (1 + (markupPercent / 100)));
        return obj;
    };

    if (Array.isArray(productOrArray)) {
        return productOrArray.map(calculate);
    }
    return calculate(productOrArray);
};

// Helper to check and apply staged data
const reconcileStagedData = async (product) => {
    if (product.nextUpdateAt && product.stagedData && new Date() >= product.nextUpdateAt) {
        const staged = product.stagedData;
        product.title = staged.title;
        product.description = staged.description;
        product.price = staged.price;
        product.originalPrice = staged.originalPrice;
        product.category = staged.category;
        product.coverImage = staged.coverImage;
        product.filePath = staged.filePath;
        
        product.stagedData = null;
        product.nextUpdateAt = null;
        await product.save();
    }
    return product;
};

// Get all products (Ranked by Trust & Engagement)
router.get('/', async (req, res) => {
    try {
        // Ranking Logic: Sort by Admin Weightage first, then Trust Score, then popularity (views), then newest
        const products = await Product.find({ isApproved: true, isPublished: true })
            .sort({ visibilityWeightage: -1, trustScore: -1, views: -1, createdAt: -1 });
            
        const resolvedProducts = await Promise.all(products.map(p => reconcileStagedData(p)));
        const pricedProducts = await applyPdfPricing(resolvedProducts);
        res.json(pricedProducts);
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Get featured products (Top Rated)
router.get('/featured', async (req, res) => {
    try {
        // Featured: High visibility weightage / high trust score books or overall top ranked
        const products = await Product.find({ isApproved: true, isPublished: true })
            .sort({ visibilityWeightage: -1, trustScore: -1, views: -1 })
            .limit(10);

        const resolvedProducts = await Promise.all(products.map(p => reconcileStagedData(p)));
        const pricedProducts = await applyPdfPricing(resolvedProducts);
        res.json(pricedProducts);
    } catch (err) {
        console.error("FEATURED PRODUCTS ERROR:", err);
        res.status(500).json({ error: 'Server error', detail: "DEBUG: " + (err.stack || err.message || "Unknown error") });
    }
});

// Get single product
router.get('/:id', async (req, res) => {
    const { id } = req.params;
    try {
        let product = await Product.findById(id);
        if (!product) return res.status(404).json({ message: 'Product not found' });
        
        product = await reconcileStagedData(product);
        const pricedProduct = await applyPdfPricing(product);
        res.json(pricedProduct);
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

module.exports = router;
