const express = require('express');
const router = express.Router();
const { verifyToken, isSeller, isAdmin } = require('../middleware/auth');
const SellerApplication = require('../models/SellerApplication');
const User = require('../models/User');
const Product = require('../models/Product');
const EditRequest = require('../models/EditRequest');
const Payout = require('../models/Payout');
const Order = require('../models/Order');
const Setting = require('../models/Setting');
const path = require('path');
const fs = require('fs');
const AuditLog = require('../models/AuditLog');
const AffiliateLink = require('../models/AffiliateLink');
const crypto = require('crypto');

// 1. Submit Seller Application (Updated with payment preference)
router.post('/apply', verifyToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const { onboardingFeeMethod, onboardingFeeAmount } = req.body;
        
        const existingApp = await SellerApplication.findOne({ user: userId });
        if (existingApp) {
            return res.status(400).json({ message: 'Application already submitted. Please wait for review.' });
        }

        console.log('Received files keys:', req.files ? Object.keys(req.files) : 'No files');

        if (!req.files || !req.files.profilePhoto || !req.files.governmentIdImage) {
            const missing = [];
            if (!req.files) missing.push('No files found');
            else {
                if (!req.files.profilePhoto) missing.push('profilePhoto');
                if (!req.files.governmentIdImage) missing.push('governmentIdImage');
            }
            return res.status(400).json({ message: `Missing documentation! Detecting: [${missing.join(', ')}] missing.` });
        }

        const profilePhotoPath = `/uploads/sellers/${userId}-profile-${Date.now()}${path.extname(req.files.profilePhoto.name)}`;
        const idImagePath = `/uploads/sellers/${userId}-id-${Date.now()}${path.extname(req.files.governmentIdImage.name)}`;

        await req.files.profilePhoto.mv(path.join(__dirname, '..', profilePhotoPath));
        await req.files.governmentIdImage.mv(path.join(__dirname, '..', idImagePath));

        const application = new SellerApplication({
            user: userId,
            fullName: req.body.fullName,
            dob: req.body.dob,
            phone: req.body.phone,
            email: req.body.email,
            address: req.body.address,
            bankDetails: {
                accountNumber: req.body.accountNumber,
                ifscCode: req.body.ifscCode,
                accountHolderName: req.body.accountHolderName
            },
            profilePhoto: profilePhotoPath,
            governmentId: {
                type: req.body.governmentIdType,
                number: req.body.governmentIdNumber,
                image: idImagePath
            },
            timeline: [{ status: 'submitted', note: `Application received. Plan: ${onboardingFeeMethod}` }]
        });

        await application.save();

        // Update User with payment choice
        await User.findByIdAndUpdate(userId, { 
            sellerApplicationStatus: 'submitted',
            onboardingFeeMethod: onboardingFeeMethod || 'none',
            onboardingFeeAmount: onboardingFeeAmount || 0,
            onboardingFeePaid: onboardingFeeMethod === 'upfront',
            phone: req.body.phone // Sync verified phone to user record
        });

        res.status(201).json({ message: 'Application submitted successfully!', application });
    } catch (err) {
        console.error('KYC submission error:', err);
        // Extract validation errors for clarity if they exist
        if (err.name === 'ValidationError') {
            const messages = Object.values(err.errors).map(val => val.message);
            return res.status(400).json({ message: 'Validation Error', errors: messages });
        }
        res.status(500).json({ message: 'Critical failure during application submission.', error: err.message });
    }
});

// 2. Get Status
router.get('/application-status', verifyToken, async (req, res) => {
    try {
        const application = await SellerApplication.findOne({ user: req.user.id });
        res.json(application || { status: 'none' });
    } catch (err) {
        res.status(500).json({ message: 'Error fetching status' });
    }
});

// 3. Seller Dashboard with DEBT ENFORCEMENT ENGINE
router.get('/dashboard', verifyToken, isSeller, async (req, res) => {
    try {
        const seller = await User.findById(req.user.id);
        // --- ENFORCEMENT ENGINE START ---
        const now = new Date();
        const regDate = seller.sellerRegistrationDate || seller.createdAt;
        const daysSinceReg = Math.floor((now - regDate) / (1000 * 60 * 60 * 24));
        
        const freezeDate = new Date(regDate);
        freezeDate.setDate(freezeDate.getDate() + 18);
        
        const delistingDate = new Date(regDate);
        delistingDate.setDate(delistingDate.getDate() + 37);

        let warning = 'none';
        let isRestricted = false;
        let showRevenueOnly = false;

        if (!seller.onboardingFeePaid) {
            // Stage 1: 15-Day Primary Warning
            if (daysSinceReg >= 15 && daysSinceReg < 18) {
                warning = 'payment_pending_15d';
                await User.findByIdAndUpdate(seller._id, { warningType: 'payment_pending_15d' });
            } 
            // Stage 2: 18-Day Account Freeze (3 days after warning)
            else if (daysSinceReg >= 18) {
                isRestricted = true;
                showRevenueOnly = true;
                warning = 'account_frozen';
                await User.findByIdAndUpdate(seller._id, { isDashboardRestricted: true, warningType: 'account_frozen' });

                // Deactivate Affiliate Links (Business Logic)
                await AffiliateLink.updateMany({ seller: seller._id }, { isActive: false });
            }

            // Stage 3 & 4: Second Cycle - Final Warning & Removal
            if (daysSinceReg >= 30) {
                // Stage 4: Day 37 - Removal from Platform
                if (daysSinceReg >= 37 || seller.lostListingsDueToDebt) {
                    if (!seller.lostListingsDueToDebt) {
                        await Product.updateMany({ seller: seller._id }, { isPublished: false });
                        await User.findByIdAndUpdate(seller._id, { lostListingsDueToDebt: true, warningType: 'listings_removed' });
                    }
                    warning = 'listings_removed';
                } else {
                    warning = 'delisting_imminent_7d';
                    await User.findByIdAndUpdate(seller._id, { warningType: 'delisting_imminent_7d' });
                }
            }
        } else {
            // Re-activate links if they were frozen and now paid
            if (seller.isDashboardRestricted) {
                await AffiliateLink.updateMany({ seller: seller._id }, { isActive: true });
                await User.findByIdAndUpdate(seller._id, { isDashboardRestricted: false, warningType: 'none', lostListingsDueToDebt: false });
            }
        }
        // --- ENFORCEMENT ENGINE END ---
        
        const delaySetting = await Setting.findOne({ key: 'payout_delay_days' });
        const delayDays = delaySetting ? parseInt(delaySetting.value) : 15;
        const feeSetting = await Setting.findOne({ key: 'seller_onboarding_fee' });
        const systemFee = feeSetting ? parseInt(feeSetting.value) : 0;

        const products = await Product.find({ seller: seller._id });
        const payouts = await Payout.find({ seller: seller._id }).sort({ createdAt: -1 });
        const completedOrders = await Order.find({ sellerId: seller._id, status: 'completed' });
        
        // --- GLOBAL AUTO-HARVEST RECONCILIATION ---
        // Automatically apply ANY existing earnings to debt for ALL unpaid sellers
        if (!seller.onboardingFeePaid) {
            const totalRevenue = completedOrders.reduce((sum, o) => sum + o.sellerEarnings, 0);
            const target = seller.onboardingFeeAmount || systemFee;
            
            if (totalRevenue > 0) {
                const newDeducted = Math.min(totalRevenue, target);
                if (newDeducted > (seller.onboardingFeeDeducted || 0)) {
                    seller.onboardingFeeDeducted = newDeducted;
                    // Force method to'deduct_from_revenue' if we've started harvesting
                    seller.onboardingFeeMethod = 'deduct_from_revenue';
                    
                    if (seller.onboardingFeeDeducted >= target) {
                        seller.onboardingFeePaid = true;
                        seller.isFrozen = false;
                        seller.warningType = 'none';
                        seller.isDashboardRestricted = false;
                        isRestricted = false;
                    }
                    await seller.save();
                }
            }
        }

        let totalEarnings = 0;
        let availableBalance = 0;
        let pendingBalance = 0;
        const cutoffDate = new Date(new Date().setDate(new Date().getDate() - delayDays));

        completedOrders.forEach(order => {
            totalEarnings += order.sellerEarnings;
            if (new Date(order.createdAt) <= cutoffDate) {
                availableBalance += order.sellerEarnings;
            } else {
                pendingBalance += order.sellerEarnings;
            }
        });

        // Deduct the onboarding fee from the actual withdrawable balance for display
        const totalAlreadyDeducted = seller.onboardingFeeDeducted || 0;
        availableBalance = Math.max(0, availableBalance - totalAlreadyDeducted);
        // If debt exceeds available, adjust pending display
        if (totalAlreadyDeducted > (totalEarnings - pendingBalance)) {
             pendingBalance = Math.max(0, pendingBalance - (totalAlreadyDeducted - (totalEarnings - pendingBalance)));
        }

        const totalPaid = payouts.filter(p => p.status === 'completed').reduce((sum, p) => sum + p.netPayout, 0);
        availableBalance = Math.max(0, availableBalance - totalPaid);

        // Attach pending edit request status and count to products
        const editRequests = await EditRequest.find({ seller: seller._id });
        const editLimitSetting = await Setting.findOne({ key: 'max_edit_requests_per_product' });
        const globalEditLimit = editLimitSetting ? parseInt(editLimitSetting.value) : 5;

        const productsWithMeta = products.map(p => {
            const productRequests = editRequests.filter(er => er.product.toString() === p._id.toString());
            const hasPending = productRequests.some(er => er.status === 'pending');
            return { 
                ...p.toObject(), 
                hasPendingEdit: hasPending,
                editRequestsUsed: productRequests.length,
                editRequestsRemaining: Math.max(0, globalEditLimit - productRequests.length)
            };
        });

        const totalViews = products.reduce((sum, p) => sum + (p.views || 0), 0);
        const topProduct = products.length > 0 ? products.reduce((prev, curr) => (prev.views > curr.views) ? prev : curr) : null;
        
        const recentOrders = await Order.find({ sellerId: seller._id, status: 'completed' })
            .select('productTitle productPrice sellerEarnings createdAt customerDetails')
            .sort({ createdAt: -1 })
            .limit(5);


        // Force debt calculation based on global policy if not paid
        let debt = 0;
        if (!seller.onboardingFeePaid) {
            debt = seller.onboardingFeeAmount && seller.onboardingFeeAmount > 0 
                ? seller.onboardingFeeAmount 
                : systemFee;
        }

        res.json({
            isRestricted,
            showRevenueOnly,
            warning,
            daysSinceReg,
            freezeDate,
            delistingDate,
            onboardingPolicy: await Setting.findOne({ key: 'onboarding_policy_details' }).then(s => s ? s.value : null),
            stats: {
                totalEarnings,
                availableBalance,
                pendingBalance,
                totalViews,
                topProduct: topProduct ? { title: topProduct.title, views: topProduct.views } : null,
                payoutDelayDays: delayDays,
                onboardingFeeDebt: Math.max(0, (seller.onboardingFeeAmount || systemFee) - (seller.onboardingFeeDeducted || 0)),
                globalEditLimit
            },
            recentOrders,
            products: showRevenueOnly ? [] : productsWithMeta,
            payouts,
            onboardingFeeMethod: seller.onboardingFeeMethod,
            onboardingFeePaid: seller.onboardingFeePaid,
            onboardingFeeAmount: seller.onboardingFeeAmount || systemFee,
            onboardingFeeDeducted: seller.onboardingFeeDeducted || 0
        });

    } catch (err) {
        res.status(500).json({ message: 'Error fetching stats', error: err.message });
    }
});

// 4. Onboarding Order (Razorpay)
router.post('/create-onboarding-order', verifyToken, async (req, res) => {
    try {
        const feeSetting = await Setting.findOne({ key: 'seller_onboarding_fee' });
        const amount = feeSetting ? parseInt(feeSetting.value) : 0;
        if (amount <= 0) return res.json({ skipPayment: true });

        const Razorpay = require('razorpay');
        const razorpay = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });

        const options = { amount: amount * 100, currency: 'INR', receipt: `onboard_${req.user.id}` };
        const order = await razorpay.orders.create(options);
        res.json({ ...order, razorpayKeyId: process.env.RAZORPAY_KEY_ID });
    } catch (err) {
        // Mock fallback for simulation
        res.json({ orderId: `mock_${Date.now()}`, amount: 0, isSimulation: true });
    }
});

// 5. Verify Payment
router.post('/verify-onboarding-payment', verifyToken, async (req, res) => {
    try {
        const { isSimulation } = req.body;
        // In simulation or real, we mark paid
        await User.findByIdAndUpdate(req.user.id, { 
            onboardingFeePaid: true,
            isDashboardRestricted: false,
            warningType: 'none'
        });
        // Publish books if were delisted
        await Product.updateMany({ seller: req.user.id }, { isPublished: true });

        // LOG ACTION
        await new AuditLog({
            seller: req.user.id,
            type: 'onboarding_paid',
            title: 'Onboarding Obligations Met',
            description: 'The platform onboarding fee has been successfully settled. Account restrictions removed.',
            severity: 'success'
        }).save();
        
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ message: 'Failed' });
    }
});

// 6. Product Actions (Locked if restricted)
router.post('/products', verifyToken, isSeller, async (req, res) => {
    const user = await User.findById(req.user.id);
    if (user.isDashboardRestricted) return res.status(403).json({ message: 'Account restricted due to unpaid dues.' });
    
    try {
        // Fetch Capacity & Size Limits
        const [maxListings, maxCoverMB, maxPdfMB] = await Promise.all([
            Setting.findOne({ key: 'max_listings_per_seller' }),
            Setting.findOne({ key: 'max_cover_size_mb' }),
            Setting.findOne({ key: 'max_pdf_size_mb' })
        ]);

        const listingLimit = maxListings ? parseInt(maxListings.value) : 1000; // default safe high
        const coverLimit = maxCoverMB ? parseInt(maxCoverMB.value) : 2; // default 2MB
        const pdfLimit = maxPdfMB ? parseInt(maxPdfMB.value) : 20; // default 20MB

        // 1. Check Listing Quota
        const sellerProductCount = await Product.countDocuments({ seller: req.user._id });
        if (sellerProductCount >= listingLimit) {
            return res.status(400).json({ message: `Listing limit reached! Your plan allows maximum ${listingLimit} ebooks.` });
        }

        // 2. Validate File Sizes
        if (req.files) {
            if (req.files.cover_image && (req.files.cover_image.size > coverLimit * 1024 * 1024)) {
                return res.status(400).json({ message: `Cover image too large! Maximum allowed is ${coverLimit}MB.` });
            }
            if (req.files.ebook_file && (req.files.ebook_file.size > pdfLimit * 1024 * 1024)) {
                return res.status(400).json({ message: `PDF manuscript too large! Maximum allowed is ${pdfLimit}MB.` });
            }
        }

        const { title, author, authorEligibility, description, price, originalPrice, category, examQuestions, examActive } = req.body;
        
        // Handle file paths if uploaded
        let coverPath = '';
        let ebookPath = '';
        
        if (req.files) {
            if (req.files.cover_image) {
                coverPath = `/uploads/covers/${Date.now()}_${req.files.cover_image.name.replace(/\s+/g, '_')}`;
                await req.files.cover_image.mv(path.join(__dirname, '..', coverPath));
            }
            if (req.files.ebook_file) {
                ebookPath = `/uploads/ebooks/${Date.now()}_${req.files.ebook_file.name.replace(/\s+/g, '_')}`;
                await req.files.ebook_file.mv(path.join(__dirname, '..', ebookPath));
            }
        }

        const product = new Product({ 
            title, 
            author,
            authorEligibility,
            description, 
            price, 
            originalPrice, 
            category,
            coverImage: coverPath,
            filePath: ebookPath,
            seller: req.user.id, 
            isApproved: false,
            isPublished: false,
            examActive: examActive === 'true' || examActive === true,
            examQuestions: typeof examQuestions === 'string' ? JSON.parse(examQuestions) : examQuestions
        });
        
        await product.save();
        res.status(201).json(product);
    } catch (err) {
        console.error("Product create error:", err);
        res.status(500).json({ message: 'Failed to create product listing.' });
    }
});

const Message = require('../models/Message');

// Fetch Administrative Directives
router.get('/messages', verifyToken, async (req, res) => {
    try {
        const messages = await Message.find({ 
            $or: [
                { recipient: req.user._id },
                { type: 'broadcast' }
            ]
        }).sort({ createdAt: -1 });
        res.json(messages);
    } catch (err) {
        res.status(500).json({ error: 'Sync Error' });
    }
});

// Acknowledge Directive
router.put('/messages/:id/acknowledge', verifyToken, async (req, res) => {
    try {
        const message = await Message.findOneAndUpdate(
            { _id: req.params.id, recipient: req.user._id },
            { isAcknowledged: true, acknowledgedAt: new Date() },
            { new: true }
        );
        if (!message) return res.status(404).json({ error: 'Message not found.' });

        // LOG ACTION
        await new AuditLog({
            seller: req.user._id,
            type: 'directive_acknowledged',
            title: 'Directive Acknowledged',
            description: `Seller acknowledged the directive regarding: "${message.topic || 'Administrative Topic'}"`,
            severity: 'success'
        }).save();

        res.json({ message: 'Directive acknowledged.' });
    } catch (err) {
        res.status(500).json({ error: 'ACK Error' });
    }
});

// 10. Request Product Edit
router.post('/products/:id/request-edit', verifyToken, isSeller, async (req, res) => {
    try {
        const { reason, changes } = req.body; // changes is { title, description, category, etc. }
        const productId = req.params.id;

        const product = await Product.findOne({ _id: productId, seller: req.user.id });
        if (!product) return res.status(404).json({ message: 'Product not found.' });

        // Check for active pending request
        const existingPending = await EditRequest.findOne({ product: productId, status: 'pending' });
        if (existingPending) return res.status(400).json({ message: 'A pending request already exists for this book.' });

        // Fetch revision limit policy
        const limitSetting = await Setting.findOne({ key: 'max_edit_requests_per_product' });
        const revisionLimit = limitSetting ? parseInt(limitSetting.value) : 5;

        // Count total lifetime requests for this product
        const totalRequests = await EditRequest.countDocuments({ product: productId });
        if (totalRequests >= revisionLimit) {
            return res.status(403).json({ 
                message: `Strategic Revision Limit Reached. You have exhausted your allowance of ${revisionLimit} edits for this asset.` 
            });
        }

        const editRequest = new EditRequest({
            seller: req.user.id,
            product: productId,
            changeDescription: reason,
            requestedChanges: changes
        });

        await editRequest.save();

        // LOG ACTION
        await new AuditLog({
            seller: req.user.id,
            type: 'edit_request',
            title: 'Revision Proposed',
            description: `Seller proposed changes for "${product.title}"`,
            severity: 'info',
            metadata: { productId: product._id, requestId: editRequest._id }
        }).save();

        res.status(201).json({ message: 'Edit request dispatched for administrative review.' });
    } catch (err) {
        res.status(500).json({ message: 'Request Error', error: err.message });
    }
});

// Fetch Seller Audit Logs (Personal History)
router.get('/audit-logs', verifyToken, async (req, res) => {
    try {
        const logs = await AuditLog.find({ seller: req.user._id })
            .sort({ createdAt: -1 })
            .limit(50);
        res.json(logs);
    } catch (err) {
        res.status(500).json({ error: 'History Retrieval Error' });
    }
});

// --- Affiliate Link System ---

// 12. Create Affiliate Link
router.post('/affiliate-links', verifyToken, isSeller, async (req, res) => {
    const { productId, label } = req.body;
    try {
        const [maxLinksSetting, maxProductLinksSetting, currentLinksCount, currentProductLinksCount] = await Promise.all([
            Setting.findOne({ key: 'max_affiliate_links_per_seller' }),
            Setting.findOne({ key: 'max_affiliate_links_per_product' }),
            AffiliateLink.countDocuments({ seller: req.user.id }),
            AffiliateLink.countDocuments({ seller: req.user.id, product: productId })
        ]);

        const sellerLimit = maxLinksSetting ? parseInt(maxLinksSetting.value) : 10;
        const productLimit = maxProductLinksSetting ? parseInt(maxProductLinksSetting.value) : 3;

        if (currentLinksCount >= sellerLimit) {
            return res.status(403).json({ message: `Global Affiliate Quota Full (${sellerLimit}).` });
        }
        if (currentProductLinksCount >= productLimit) {
            return res.status(403).json({ message: `Product-Specific Link Limit Reached (${productLimit}).` });
        }

        const code = crypto.randomBytes(4).toString('hex').toUpperCase(); // 8 char unique code
        const newLink = new AffiliateLink({
            seller: req.user.id,
            product: productId,
            label: label || 'Standard Campaign',
            code
        });
        await newLink.save();

        // Audit Log
        await new AuditLog({
            seller: req.user.id,
            type: 'affiliate_link_created',
                title: 'Marketing Campaign Initialized',
            description: `Generated new affiliate track: "${label}" for product insight.`,
            severity: 'info'
        }).save();

        res.status(201).json(newLink);
    } catch (err) {
        res.status(500).json({ message: 'Engine failure producing link.' });
    }
});

// 13. Get Seller's Affiliate Links
router.get('/affiliate-links', verifyToken, isSeller, async (req, res) => {
    try {
        const links = await AffiliateLink.find({ seller: req.user.id })
            .populate('product', 'title price coverImage')
            .sort({ createdAt: -1 });
        res.json(links);
    } catch (err) {
        res.status(500).json({ message: 'Failed to retrieve marketing data.' });
    }
});

// 14. Export Customer Data for a Product (JSON for Client PDF)
router.get('/products/:id/customers/export', verifyToken, isSeller, async (req, res) => {
    try {
        const product = await Product.findOne({ _id: req.params.id, seller: req.user.id });
        if (!product) return res.status(404).json({ message: 'Asset not found or unauthorized.' });

        // Find all successful orders for this product
        const orders = await Order.find({ product: req.params.id, status: 'completed' })
            .populate('user', 'email name');
        
        const customerData = orders.map(o => ({
            name: o.user?.name || 'Anonymous',
            email: o.user?.email || 'N/A',
            date: o.createdAt.toISOString().split('T')[0]
        }));

        res.json({ productTitle: product.title, customers: customerData });
    } catch (err) {
        res.status(500).json({ message: 'Extraction Failure', detail: err.message });
    }
});

// 15. Export Customer Data for a specific Affiliate Link (JSON for Client PDF)
router.get('/affiliate-links/:id/customers/export', verifyToken, isSeller, async (req, res) => {
    try {
        const link = await AffiliateLink.findOne({ _id: req.params.id, seller: req.user.id })
            .populate('product', 'title');
        
        if (!link) return res.status(404).json({ message: 'Affiliate track not found or unauthorized.' });

        // Find all successful orders for this specific referral code
        const orders = await Order.find({ referralCode: link.code, status: 'completed' })
            .populate('user', 'email name');
        
        const customerData = orders.map(o => ({
            name: o.user?.name || 'Anonymous',
            email: o.user?.email || 'N/A',
            price: `₹${o.amount}`,
            date: o.createdAt.toISOString().split('T')[0]
        }));

        res.json({ 
            campaign: link.label, 
            totalClicks: link.clicks || 0,
            totalSales: link.sales || 0,
            customers: customerData 
        });
    } catch (err) {
        res.status(500).json({ message: 'Extraction Failure', detail: err.message });
    }
});

module.exports = router;
