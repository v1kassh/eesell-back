const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const Product = require('../models/Product');
const User = require('../models/User');
const Order = require('../models/Order');
const { verifyToken } = require('../middleware/auth');
const { generateInvoice } = require('../invoice');
const path = require('path');
const fs = require('fs');
const DailyMetric = require('../models/DailyMetric');
const Analytics = require('../models/Analytics');
const Coupon = require('../models/Coupon');
const AffiliateLink = require('../models/AffiliateLink');
const Setting = require('../models/Setting');
const { sendOrderInvoiceEmail, sendPayoutNotificationEmail } = require('../utils/mailer');

let razorpay = null;
if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_ID !== 'YOUR_RAZORPAY_KEY_ID') {
    razorpay = new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET
    });
}

// Create Order (Integrated with Simulation Mode)
router.post('/create-order', verifyToken, async (req, res) => {
    const { productId, couponCode, purchaseType, referralCode } = req.body;
    try {
        const product = await Product.findById(productId);
        if (!product || !product.isPublished) return res.status(404).json({ message: 'Ebook currently unavailable for purchase' });

        // Enforce rating for previous purchases
        const unratedOrders = await Order.find({ user: req.user.id, status: 'completed', rating: 0 }).populate('product', 'title coverImage');
        let unratedOrder = null;
        for (let order of unratedOrders) {
            // Skip prompting if the user has already rated this specific ebook in a different order
            const hasRatedBefore = await Order.findOne({ user: req.user.id, product: order.product._id, rating: { $gt: 0 } });
            if (!hasRatedBefore) {
                unratedOrder = order;
                break;
            }
        }

        // If a genuinely unrated product exists, block checkout
        if (unratedOrder) {
            return res.status(403).json({ 
                message: 'Please rate your previously purchased ebook before buying a new one.',
                requiresRating: true,
                unratedOrder: unratedOrder
            });
        }

        const Setting = require('../models/Setting');
        const markupSetting = await Setting.findOne({ key: 'pdf_markup_percent' });
        const markupPercent = markupSetting ? parseFloat(markupSetting.value) : 20;

        let basePrice = product.price;
        if (purchaseType === 'pdf') {
            basePrice = Math.round(product.price * (1 + (markupPercent / 100)));
        }
        let finalAmount = basePrice;
        let discountApplied = 0;
        let couponObj = null;

        if (couponCode) {
            couponObj = await Coupon.findOne({ code: couponCode, isActive: true });
            const isApplicable = couponObj && (couponObj.applyToAll || couponObj.applicableProducts.includes(productId));
            
            if (isApplicable && new Date() <= new Date(couponObj.expiryDate) && couponObj.usedCount < couponObj.usageLimit) {
                if (couponObj.type === 'percent') {
                    discountApplied = (basePrice * couponObj.value) / 100;
                } else {
                    discountApplied = couponObj.value;
                }
                finalAmount = Math.max(0, basePrice - discountApplied);
            }
        }

        // MOCK / SIMULATION MODE if Razorpay is not configured
        if (!razorpay) {
            console.log("SIMULATION MODE: Creating mock order for testing");
            const mockOrderId = `mock_order_${Date.now()}`;
            const order = new Order({
                user: req.user.id,
                product: product._id,
                amount: finalAmount,
                couponCode: couponObj?.code,
                discountAmount: discountApplied,
                status: 'pending',
                paymentId: mockOrderId,
                referralCode: referralCode
            });
            await order.save();
            return res.json({
                orderId: mockOrderId,
                amount: finalAmount * 100,
                currency: 'INR',
                product: product,
                isSimulation: true
            });
        }

        const options = {
            amount: Math.round(finalAmount * 100),
            currency: 'INR',
            receipt: `order_${Date.now()}`
        };

        const rzpOrder = await razorpay.orders.create(options);

        // Insert into DB as pending
        const order = new Order({
            user: req.user.id,
            product: product._id,
            amount: finalAmount,
            purchaseType: purchaseType || 'subscription',
            couponCode: couponObj?.code,
            discountAmount: discountApplied,
            status: 'pending',
            paymentId: rzpOrder.id,
            referralCode: referralCode
        });
        await order.save();

        res.json({
            orderId: rzpOrder.id,
            amount: rzpOrder.amount,
            receipt: rzpOrder.receipt,
            currency: rzpOrder.currency,
            razorpayKeyId: process.env.RAZORPAY_KEY_ID,
            product: product
        });
    } catch (err) {
        console.error("Order creation error:", err);
        res.status(500).json({ error: 'Order Error', detail: err.message });
    }
});

// Verify Payment
router.post('/verify-payment', verifyToken, async (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, isSimulation } = req.body;
    
    // Skip signature check if in simulation mode
    if (!(isSimulation && razorpay_order_id.startsWith('mock_order_'))) {
        const key_secret = process.env.RAZORPAY_KEY_SECRET;
        const shasum = crypto.createHmac('sha256', key_secret);
        shasum.update(`${razorpay_order_id}|${razorpay_payment_id}`);
        const digest = shasum.digest('hex');

        if (digest !== razorpay_signature) {
            return res.status(400).json({ message: 'Transaction not legitimate!' });
        }
    }

    try {
        const order = await Order.findOne({ paymentId: razorpay_order_id, user: req.user.id });
        if (!order) return res.status(404).json({ message: 'Order not found' });

        const product = await Product.findById(order.product);
        if (!product) return res.status(404).json({ message: 'Product not found' });

        // Financial Breakdown Integration
        const Setting = require('../models/Setting');
        const commissionSetting = await Setting.findOne({ key: 'platform_commission' });
        const commissionPercent = commissionSetting ? parseFloat(commissionSetting.value) : 10; // Default 10%

        // SELLER PAYOUT: Calculated based on their original listed price, NOT the checkout amount
        const sellerShare = (product.price * (100 - commissionPercent)) / 100;
        let finalSellerShare = sellerShare;
        let onboardingDeduction = 0;

        // --- AUTOMATIC ONBOARDING FEE DEDUCTION LOGIC ---
        const seller = await User.findById(product.seller);
        const Payout = require('../models/Payout'); // Import Payout model
        
        if (seller && !seller.onboardingFeePaid && seller.onboardingFeeMethod === 'deduct_from_revenue') {
            const target = seller.onboardingFeeAmount || 0;
            const alreadyDeducted = seller.onboardingFeeDeducted || 0;
            const remaining = Math.max(0, target - alreadyDeducted);

            if (remaining > 0) {
                onboardingDeduction = Math.min(sellerShare, remaining);
                finalSellerShare = sellerShare - onboardingDeduction;
                
                // 1. Create a History Entry for the deduction
                await new Payout({
                    seller: seller._id,
                    earnings: onboardingDeduction,
                    platformCharges: 0,
                    onboardingFeeDeduction: onboardingDeduction,
                    netPayout: 0, // No money goes to seller's hand
                    type: 'auto_deduction',
                    status: 'completed',
                    adminConfirmed: true,
                    auditLog: [{
                        action: 'automatic_recovery',
                        details: `Auto-harvested ₹${onboardingDeduction} from total ₹${sellerShare} earnings for ebook "${product.title}"`
                    }]
                }).save();

                // 2. Update Seller Record
                seller.onboardingFeeDeducted = alreadyDeducted + onboardingDeduction;
                if (seller.onboardingFeeDeducted >= target) {
                    seller.onboardingFeePaid = true;
                    seller.isFrozen = false; 
                }
                await seller.save();

                // 3. Send Payout Cycle Debt Email Notification
                sendPayoutNotificationEmail(seller, onboardingDeduction, 'deducted', `Auto-harvested ₹${onboardingDeduction} from your total earnings for ebook "${product.title}" to clear pending onboarding/system debts.`).catch(e => console.log('Mail Err:', e));
            }
        }

        const platformShare = order.amount - finalSellerShare;

        order.status = 'completed';
        order.paymentId = isSimulation ? `mock_pay_${Date.now()}` : razorpay_payment_id;
        order.sellerId = product.seller;
        order.platformEarnings = platformShare;
        order.sellerEarnings = finalSellerShare;
        order.commissionRate = commissionPercent;
        
        // Strategy Setup: If subscription, set exam state
        if (order.purchaseType === 'subscription') {
            order.examStatus = 'pending';
        }

        // Ensure directories exist
        const invoicesDir = path.join(__dirname, '../invoices');
        if (!fs.existsSync(invoicesDir)) fs.mkdirSync(invoicesDir, { recursive: true });

        // Generate Invoice
        const userData = await User.findById(req.user.id);
        
        const invoiceFilename = `invoice_${order._id}.pdf`;
        const invoicePath = path.join(invoicesDir, invoiceFilename);
        await generateInvoice(order, userData, product, invoicePath);

        order.invoicePath = `/invoices/${invoiceFilename}`;
        await order.save();

        // Dispatch Invoice and Access Confirmation Email
        sendOrderInvoiceEmail(userData, order, product).catch(e => console.error("Invoice Email Err:", e));

        // Increment Coupon Usage if applicable
        if (order.couponCode) {
            await Coupon.findOneAndUpdate(
                { code: order.couponCode },
                { $inc: { usedCount: 1 } }
            );
        }

        // Increment daily metrics for chart
        const today = new Date().toISOString().split('T')[0];
        
        // 1. Daily snapshot
        await DailyMetric.findOneAndUpdate(
            { date: today }, 
            { $inc: { revenue: order.amount, orders: 1 } }, 
            { upsert: true }
        );

        // 2. Global analytics total revenue
        await Analytics.findOneAndUpdate(
            {}, 
            { 
                $inc: { 
                    totalRevenue: order.amount,
                    totalPlatformProfit: platformShare 
                }, 
                lastUpdated: Date.now() 
            }, 
            { upsert: true }
        );
        
        // 3. Mark Affiliate Conversion if applicable
        if (order.referralCode) {
            await AffiliateLink.findOneAndUpdate(
                { code: order.referralCode },
                { 
                    $inc: { 
                        sales: 1, 
                        totalRev: order.amount 
                    } 
                }
            );
        }

        res.json({ message: 'Payment verified successfully', orderId: order._id });
    } catch (err) {
        console.error("Verification error:", err);
        res.status(500).json({ error: 'Verification Error', detail: err.message });
    }
});

// Get User Orders (Same as before)
router.get('/my-orders', verifyToken, async (req, res) => {
    try {
        const orders = await Order.find({ user: req.user.id, status: 'completed' })
            .populate('product')
            .sort({ createdAt: -1 });
        res.json(orders);
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Submit Exam (Strict One-Attempt Logic)
router.post('/submit-exam/:orderId', verifyToken, async (req, res) => {
    const { orderId } = req.params;
    const { score } = req.body;

    try {
        const order = await Order.findOne({ _id: orderId, user: req.user.id });
        if (!order) return res.status(404).json({ message: 'Order not found' });
        
        // Block multiple attempts (One-Shot Rule)
        if (order.examStatus !== 'none' && order.examStatus !== 'pending') {
            return res.status(400).json({ message: 'You have already exhausted your single mastery attempt for this asset.' });
        }

        order.examResult = score;
        order.examDate = new Date();

        // Check against product pass score or default 80%
        const product = await Product.findById(order.product);
        const passTarget = product?.examPassScore || 80;

        if (score >= passTarget) {
            order.examStatus = 'passed';
            order.refundStatus = 'pending'; // Eligible for claim
        } else {
            order.examStatus = 'failed';
        }

        await order.save();
        res.json({ 
            message: score >= passTarget ? 'Mastery Verified! You are now eligible to claim your refund.' : 'Mastery Score Insufficient. Exam locked.',
            score
        });

    } catch (err) {
        res.status(500).json({ error: 'Submission failed', detail: err.message });
    }
});

// Explicitly Claim Mastery Refund
router.post('/claim-refund/:orderId', verifyToken, async (req, res) => {
    const { orderId } = req.params;

    try {
        const order = await Order.findOne({ _id: orderId, user: req.user.id });
        if (!order) return res.status(404).json({ message: 'Order not found' });
        
        if (order.examStatus !== 'passed') {
            return res.status(400).json({ message: 'You must pass the mastery exam before claiming a refund.' });
        }

        if (order.refundStatus === 'processed' || order.refundStatus === 'completed') {
            return res.status(400).json({ message: 'Refund has already been claimed and processed.' });
        }

        // --- FETCH ADMIN REFUND SETTING ---
        const refundSetting = await Setting.findOne({ key: 'exam_refund_percent' });
        const refundPercent = refundSetting ? parseFloat(refundSetting.value) : 100; 

        // --- RAZORPAY REFUND ENGINE ---
        if (order.paymentId) {
            // Enhanced Simulation Detector: Trigger if Mock ID OR if looking at a Test Key
            const isSimulation = order.paymentId.startsWith('mock_pay_') || 
                                 order.paymentId.includes('test') || 
                                 process.env.RAZORPAY_KEY_ID?.includes('test') || 
                                 !process.env.RAZORPAY_KEY_SECRET;
            
            try {
                // Calculate precise refund amount based on price * percentage
                const rewardAmount = (order.amount * refundPercent) / 100;
                const refundAmountPaise = Math.floor(rewardAmount * 100); 
                let refundId = `sim_ref_${Date.now()}`;

                if (razorpay && !isSimulation) {
                    const refund = await razorpay.payments.refund(order.paymentId, {
                        amount: refundAmountPaise,
                        speed: 'normal',
                        notes: {
                            reason: `Mastery Reward: ${refundPercent}% of ₹${order.amount}`,
                            orderId: order._id.toString()
                        }
                    });
                    refundId = refund.id;
                }

                order.refundId = refundId;
                order.refundStatus = 'processed';
                order.refundAmount = rewardAmount;
                order.examStatus = 'completed';
                await order.save();

                return res.json({ 
                    message: `Success! Your Mastery Reward of ₹${rewardAmount.toFixed(2)} (${refundPercent}%) has been credited to your original payment method.`,
                    amount: rewardAmount 
                });
            } catch (refundErr) {
                console.error('REFUND ENGINE ERROR:', refundErr);
                return res.status(500).json({ message: 'Gateway error in test mode. [SIMULATION FAILED]', error: refundErr.message });
            }
        } else {
            return res.status(400).json({ message: 'Refund impossible: No payment record found.' });
        }

    } catch (err) {
        res.status(500).json({ error: 'Claim failed', detail: err.message });
    }
});

// View Ebook in Browser
router.get('/view/:orderId', verifyToken, async (req, res) => {
    const { orderId } = req.params;
    try {
        const order = await Order.findOne({ _id: orderId, user: req.user.id, status: 'completed' }).populate('product');
        if (!order) return res.status(401).json({ message: 'Unauthorized or invalid order' });

        const relativePath = order.product.filePath; 
        const serverRoot = path.join(__dirname, '..');
        const fullPath = path.join(serverRoot, relativePath);

        if (fs.existsSync(fullPath) && (relativePath.endsWith('.pdf') || relativePath.endsWith('.epub'))) {
            // Determine file type (basic detection)
            const ext = path.extname(fullPath).toLowerCase();
            let contentType = 'application/pdf'; // Default to PDF as per context
            if (ext === '.epub') contentType = 'application/epub+zip';
            
            res.setHeader('Content-Type', contentType);
            res.setHeader('Content-Disposition', 'inline');
            res.sendFile(fullPath);
        } else {
            res.status(404).json({ message: 'File not found on server' });
        }
    } catch (err) {
        res.status(500).json({ error: 'View Error', detail: err.message });
    }
});

// Download Ebook
router.get('/download/:orderId', verifyToken, async (req, res) => {
    const { orderId } = req.params;
    try {
        const order = await Order.findOne({ _id: orderId, user: req.user.id, status: 'completed', purchaseType: 'pdf' }).populate('product');
        if (!order) return res.status(401).json({ message: 'Unauthorized or invalid order type. Only PDF buyers can download.' });

        const relativePath = order.product.filePath;
        const serverRoot = path.join(__dirname, '..');
        const fullPath = path.join(serverRoot, relativePath);

        if (fs.existsSync(fullPath) && (relativePath.endsWith('.pdf') || relativePath.endsWith('.epub'))) {
            res.download(fullPath);
        } else {
            res.status(404).json({ message: 'File not found on server' });
        }
    } catch (err) {
        res.status(500).json({ error: 'Download Error', detail: err.message });
    }
});

// @desc    Initiate PDF Upgrade for subscription buyer
// @route   POST /api/orders/upgrade-pdf/:orderId
// @access  Private
router.post('/upgrade-pdf/:orderId', verifyToken, async (req, res) => {
    try {
        const order = await Order.findById(req.params.orderId).populate('product');
        if (!order) return res.status(404).json({ message: 'Order not found' });
        if (order.user.toString() !== req.user.id) return res.status(401).json({ message: 'Unauthorized' });
        if (order.purchaseType === 'pdf') return res.status(400).json({ message: 'PDF already unlocked' });

        const markupSetting = await Setting.findOne({ key: 'pdf_markup_percent' });
        const markupPercent = parseFloat(markupSetting?.value || 20);

        // Ensure we have a valid base price to calculate from
        const basePrice = parseFloat(order.product?.price || 0);
        if (basePrice <= 0) {
            return res.status(400).json({ message: 'Invalid product pricing. Upgrade unavailable.' });
        }

        const upgradeAmount = (basePrice * markupPercent) / 100;
        const finalAmountPaise = Math.round(upgradeAmount * 100); 

        if (isNaN(finalAmountPaise) || finalAmountPaise < 100) { 
             return res.status(400).json({ message: `Minimum upgrade amount (₹1) not met. Calculated: ₹${upgradeAmount.toFixed(2)}` });
        }

        // --- SIMULATION / GATEWAY GUARD ---
        if (!razorpay) {
            console.log('SIMULATION: Razorpay not configured for Upgrade.');
            return res.json({
                razorOrderId: `sim_upg_${Date.now()}`,
                amount: finalAmountPaise,
                upgradePrice: upgradeAmount,
                markupPercent,
                isSimulation: true
            });
        }

        const options = {
            amount: finalAmountPaise, 
            currency: "INR",
            receipt: `upg_${order._id.toString().slice(-6)}_${Date.now()}`,
            notes: { orderId: order._id.toString(), type: 'pdf_upgrade' }
        };

        const razorOrder = await razorpay.orders.create(options);
        res.json({
            razorOrderId: razorOrder.id,
            amount: finalAmountPaise,
            upgradePrice: upgradeAmount,
            markupPercent,
            razorpayKeyId: process.env.RAZORPAY_KEY_ID
        });
    } catch (err) {
        console.error("PDF Upgrade Internal Error:", err);
        res.status(500).json({ error: 'Upgrade failed', detail: err.message });
    }
});

// @desc    Verify and finalize PDF Upgrade
// @route   POST /api/orders/verify-upgrade
// @access  Private
router.post('/verify-upgrade', verifyToken, async (req, res) => {
    try {
        const { razorpay_payment_id, razorpay_order_id, razorpay_signature, orderId, upgradeAmount } = req.body;
        
        // Skip signature check if in simulation mode
        let isSimulation = razorpay_order_id?.startsWith('sim_upg_');
        
        if (!isSimulation) {
            const sign = razorpay_order_id + "|" + razorpay_payment_id;
            const expectedSign = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET || 'test_secret')
                .update(sign.toString())
                .digest("hex");

            if (razorpay_signature !== expectedSign) {
                return res.status(400).json({ message: "Invalid Signature" });
            }
        }

        const order = await Order.findById(orderId).populate('product');
        if (!order) return res.status(404).json({ message: 'Order reference lost' });

        const extraAmount = parseFloat(upgradeAmount || 0);

        // Update Order
        order.purchaseType = 'pdf';
        order.amount += extraAmount; // Reflect total paid in the order record
        
        // Regenerate Invoice to reflect PDF ownership
        const invoicesDir = path.join(__dirname, '../invoices');
        if (!fs.existsSync(invoicesDir)) fs.mkdirSync(invoicesDir, { recursive: true });
        
        const userData = await User.findById(req.user.id);
        const invoiceFilename = `invoice_${order._id}.pdf`;
        const invoicePath = path.join(invoicesDir, invoiceFilename);
        
        // This will overwrite the existing subscription invoice with the PDF version
        await generateInvoice(order, userData, order.product, invoicePath);
        order.invoicePath = `/invoices/${invoiceFilename}`;

        await order.save();

        // Record metrics
        const today = new Date().toISOString().split('T')[0];
        
        // 1. Daily snapshot (Increment revenue only, count as same order)
        await DailyMetric.findOneAndUpdate(
            { date: today }, 
            { $inc: { revenue: extraAmount } }, 
            { upsert: true }
        );

        // 2. Global analytics (Increment platform profit as PDF markups are 100% platform revenue)
        await Analytics.findOneAndUpdate(
            {}, 
            { 
                $inc: { 
                    totalRevenue: extraAmount,
                    totalPlatformProfit: extraAmount 
                }, 
                lastUpdated: Date.now() 
            }, 
            { upsert: true }
        );

        res.json({ message: "Success! PDF Download access granted.", order });
    } catch (err) {
        console.error("Upgrade Verification Error:", err);
        res.status(500).json({ error: "Internal Server Error" });
    }
});

// @desc    Submit rating for an order
// @route   POST /api/orders/:orderId/rate
// @access  Private
router.post('/:orderId/rate', verifyToken, async (req, res) => {
    try {
        const { rating, reviewText } = req.body;
        if (!rating || rating < 1 || rating > 5) {
            return res.status(400).json({ message: 'Valid rating between 1 and 5 is required.' });
        }

        const order = await Order.findOne({ _id: req.params.orderId, user: req.user.id, status: 'completed' });
        if (!order) {
            return res.status(404).json({ message: 'Valid completed order not found.' });
        }

        if (order.rating > 0) {
            return res.status(400).json({ message: 'Order has already been rated.' });
        }

        // Prevent duplicate ratings for the same product across different orders
        const previousRating = await Order.findOne({ user: req.user.id, product: order.product, rating: { $gt: 0 } });
        if (previousRating) {
            return res.status(400).json({ message: 'You have already rated this product on a past order.' });
        }

        order.rating = rating;
        order.reviewText = reviewText || '';
        await order.save();

        // Update Product Rating Metrics
        const targetProduct = await Product.findById(order.product);
        if (targetProduct) {
            const currentTotal = (targetProduct.averageRating || 0) * (targetProduct.ratingCount || 0);
            const newCount = (targetProduct.ratingCount || 0) + 1;
            const newAverage = (currentTotal + rating) / newCount;
            
            targetProduct.ratingCount = newCount;
            targetProduct.averageRating = Number(newAverage.toFixed(1));
            await targetProduct.save();
        }

        res.json({ message: 'Thank you for your rating!', order });
    } catch (err) {
        console.error("Rating Submission Error:", err);
        res.status(500).json({ error: 'Failed to submit rating', detail: err.message });
    }
});

module.exports = router;
