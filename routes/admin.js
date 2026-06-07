const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const User = require('../models/User');
const Order = require('../models/Order');
const { verifyToken, isAdmin } = require('../middleware/auth');
const SellerApplication = require('../models/SellerApplication');
const path = require('path');
const Coupon = require('../models/Coupon');
const Message = require('../models/Message');
const EditRequest = require('../models/EditRequest');
const AuditLog = require('../models/AuditLog');
const Payout = require('../models/Payout');
const AffiliateLink = require('../models/AffiliateLink');
const Setting = require('../models/Setting');
const { sendKYCStatusEmail } = require('../utils/mailer');

// Protected admin routes
router.use(verifyToken, isAdmin);

const { sendMail } = require('../utils/mailer');

// Generic Fetch All Users for Broadcast System
router.get('/all-users', async (req, res) => {
    try {
        const users = await User.find({}).select('_id name email role isVerifiedSeller');
        res.json(users);
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Broadcast Custom Email
router.post('/broadcast-mail', async (req, res) => {
    const { target, userIds, specificUserIds, subject, content } = req.body;
    const finalUserIds = (target === 'specific') ? (userIds || specificUserIds) : [];
    
    try {
        let recipientEmails = [];
        
        if (target === 'all') {
            const users = await User.find({}).select('email');
            recipientEmails = users.map(u => u.email);
        } else if (target === 'sellers') {
            const sellers = await User.find({ role: 'seller' }).select('email');
            recipientEmails = sellers.map(u => u.email);
        } else if (target === 'customers') {
            const customers = await User.find({ role: 'user' }).select('email');
            recipientEmails = customers.map(u => u.email);
        } else if (target === 'specific' && Array.isArray(finalUserIds) && finalUserIds.length > 0) {
            const users = await User.find({ _id: { $in: finalUserIds } }).select('email');
            recipientEmails = users.map(u => u.email);
        } else {
            return res.status(400).json({ error: 'Invalid target or empty recipient list provided.' });
        }

        if (recipientEmails.length === 0) {
            return res.status(400).json({ error: 'No recipients matched the query.' });
        }

        // Basic wrapper HTML for broadasts
        const htmlWrapper = `
            <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 650px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
                <div style="background-color: #1e2e4f; padding: 15px; border-radius: 8px 8px 0 0; color: white;">
                    <h2 style="margin: 0; font-size: 1.25rem;">Notice from Eesell Admin</h2>
                </div>
                <div style="padding: 20px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
                    ${content.replace(/\n/g, '<br/>')}
                </div>
            </div>
        `;

        // Dispatch Bcc bulk or looping (looping for simplicity and security)
        const sendPromises = recipientEmails.map(email => sendMail(email, subject, htmlWrapper));
        await Promise.all(sendPromises);

        // Audit Log
        await new AuditLog({
            seller: req.user._id, // Admin doing it
            type: 'broadcast_mail',
            title: 'Enterprise Email Broadcast',
            description: `Sent broadcast to ${recipientEmails.length} recipients (${target}) [Subject: ${subject}]`,
            severity: 'info'
        }).save();

        res.json({ message: `Successfully queued broadcast to ${recipientEmails.length} addresses.` });
    } catch (err) {
        console.error("Broadcast Mail Error:", err);
        res.status(500).json({ error: 'Comms Failure', detail: err.message });
    }
});

// Coupons Management
router.get('/coupons', async (req, res) => {
    try {
        const coupons = await Coupon.find().sort({ createdAt: -1 });
        res.json(coupons);
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

router.post('/coupons', async (req, res) => {
    const { code, type, value, expiryDate, usageLimit, applyToAll, applicableProducts } = req.body;
    try {
        const coupon = new Coupon({ 
            code, 
            type, 
            value, 
            expiryDate, 
            usageLimit,
            applyToAll: applyToAll ?? true,
            applicableProducts: applicableProducts || []
        });
        await coupon.save();
        res.status(201).json({ message: 'Coupon created successfully', coupon });
    } catch (err) {
        res.status(400).json({ error: 'Failed to create coupon', detail: err.message });
    }
});

router.delete('/coupons/:id', async (req, res) => {
    try {
        await Coupon.findByIdAndDelete(req.params.id);
        res.json({ message: 'Coupon deleted successfully' });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Get all products (Admin view)
router.get('/products', async (req, res) => {
    try {
        const products = await Product.find().sort({ createdAt: -1 }).populate('seller', 'name email');
        res.json(products);
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Approve Product & Quality Review
router.put('/products/:id/approve', async (req, res) => {
    const { qualityScore, authorityScore, examActive, visibilityWeightage } = req.body;
    try {
        const q = Number(qualityScore) || 0;
        const a = Number(authorityScore) || 0;
        const weightage = Number(visibilityWeightage) || 0;
        const trust = (q + a) / 2;

        const product = await Product.findByIdAndUpdate(
            req.params.id, 
            { 
                isApproved: true, 
                isPublished: true,
                qualityScore: q,
                authorityScore: a,
                trustScore: trust,
                visibilityWeightage: weightage,
                examActive: examActive !== undefined ? (examActive === 'true' || examActive === true) : true
            }, 
            { new: true }
        );
        res.json({ message: 'Product reviewed and approved successfully', product });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Add Product
router.post('/products', async (req, res) => {
    const { title, author, authorEligibility, description, price, originalPrice, category, examActive, examQuestions } = req.body;
    let coverImage = null;
    let filePath = null;

    if (req.files) {
        if (req.files.cover_image) {
            const coverImageFile = req.files.cover_image;
            // Validate image type and size (5MB max)
            const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
            if (!allowedTypes.includes(coverImageFile.mimetype)) {
                return res.status(400).json({ error: 'Invalid image type. Use Jpeg, Png or Webp.' });
            }
            if (coverImageFile.size > 5 * 1024 * 1024) {
                return res.status(400).json({ error: 'Cover image must be less than 5MB.' });
            }

            const coverName = Date.now() + '_' + coverImageFile.name;
            await coverImageFile.mv(path.join(__dirname, '../uploads/', coverName));
            coverImage = '/uploads/' + coverName;
        }
        if (req.files.ebook_file) {
            const ebookFile = req.files.ebook_file;
            // Validate ebook type and size (50MB max)
            const allowedEbookTypes = ['application/pdf', 'application/epub+zip'];
            if (!allowedEbookTypes.includes(ebookFile.mimetype)) {
                return res.status(400).json({ error: 'Invalid ebook file. Only PDF and EPUB are allowed.' });
            }
            if (ebookFile.size > 50 * 1024 * 1024) {
                return res.status(400).json({ error: 'Ebook file must be less than 50MB.' });
            }

            const fileName = Date.now() + '_' + ebookFile.name;
            await ebookFile.mv(path.join(__dirname, '../ebooks/', fileName));
            filePath = '/ebooks/' + fileName;
        }
    }

    try {
        const product = new Product({ 
            title, 
            author,
            authorEligibility,
            description, 
            price, 
            originalPrice, 
            category, 
            coverImage, 
            filePath: filePath, // Sync with actual model field name
            examActive: examActive === 'true' || examActive === true,
            examQuestions: typeof examQuestions === 'string' ? JSON.parse(examQuestions) : examQuestions
        });
        await product.save();
        res.status(201).json({ message: 'Product added successfully', productId: product._id });
    } catch (err) {
        console.error("Admin Product Create Error:", err);
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Update Product (Staged for 5 minutes)
router.put('/products/:id', async (req, res) => {
    const { id } = req.params;
    const { title, author, authorEligibility, description, price, originalPrice, category, examQuestions, examActive } = req.body;
    
    try {
        const product = await Product.findById(id);
        if (!product) return res.status(404).json({ error: 'Product not found' });

        // Build NEW staged data
        const nextStaged = {
            title: title || product.title,
            author: author || product.author,
            authorEligibility: authorEligibility || product.authorEligibility,
            description: description || product.description,
            price: price || product.price,
            originalPrice: originalPrice || product.originalPrice,
            category: category || product.category,
            coverImage: product.coverImage,
            filePath: product.filePath,
            examActive: examActive !== undefined ? (examActive === 'true' || examActive === true) : product.examActive,
            examQuestions: examQuestions ? (typeof examQuestions === 'string' ? JSON.parse(examQuestions) : examQuestions) : product.examQuestions
        };

        if (req.files) {
            if (req.files.cover_image) {
                const coverImageFile = req.files.cover_image;
                const coverName = Date.now() + '_' + coverImageFile.name;
                await coverImageFile.mv(path.join(__dirname, '../uploads/', coverName));
                nextStaged.coverImage = '/uploads/' + coverName;
            }
            if (req.files.ebook_file) {
                const ebookFile = req.files.ebook_file;
                const fileName = Date.now() + '_' + ebookFile.name;
                await ebookFile.mv(path.join(__dirname, '../ebooks/', fileName));
                nextStaged.filePath = '/ebooks/' + fileName;
            }
        }

        // Apply STAGE logic: update in 5 minutes
        product.stagedData = nextStaged;
        product.nextUpdateAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes delay

        await product.save();
        res.json({ 
            message: 'Update scheduled! The live ebook will reflect changes in 5 minutes.', 
            nextUpdateAt: product.nextUpdateAt 
        });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Delete Product
router.delete('/products/:id', async (req, res) => {
    const { id } = req.params;
    try {
        await Product.findByIdAndDelete(id);
        res.json({ message: 'Product deleted successfully' });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

const Analytics = require('../models/Analytics');

// Admin Analytics
router.get('/analytics', async (req, res) => {
    try {
        // Fetch core totals
        const totalUsers = await User.countDocuments();
        const totalProducts = await Product.countDocuments();
        const completedOrders = await Order.countDocuments({ status: 'completed' });
        
        // Fetch custom tracker analytics
        const customAnalytics = await Analytics.findOne({}) || { 
            pageViews: 0, buyClicks: 0, failedPayments: 0, totalRevenue: 0, sources: {} 
        };

        // Fetch Top 10 most visited books
        const topProducts = await Product.find({})
            .sort({ views: -1 })
            .limit(10)
            .select('title views category');

        // Fetch last 7 days metrics for charting
        const DailyMetric = require('../models/DailyMetric');
        const dailyStats = await DailyMetric.find({})
            .sort({ date: -1 })
            .limit(7);
        const sortedDailyStats = dailyStats.reverse(); // Newest last for chart

        res.json({ 
            totalUsers, 
            totalProducts, 
            totalOrders: completedOrders, 
            totalRevenue: customAnalytics.totalRevenue || 0,
            pageViews: customAnalytics.pageViews,
            buyClicks: customAnalytics.buyClicks,
            failedPayments: customAnalytics.failedPayments,
            sources: customAnalytics.sources,
            topProducts,
            dailyStats: sortedDailyStats
        });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Export User Emails (CSV)
router.get('/users/export', async (req, res) => {
    try {
        const users = await User.find({ role: 'user' }).select('name email createdAt');
        
        // Manual CSV Creation
        let csv = 'Name,Email,Join_Date\n';
        users.forEach(u => {
            const date = u.createdAt ? new Date(u.createdAt).toISOString().split('T')[0] : 'N/A';
            csv += `"${u.name}","${u.email}","${date}"\n`;
        });

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=eesell-subscribers.csv');
        res.status(200).send(csv);
    } catch (err) {
        res.status(500).json({ error: 'Failed to export emails', detail: err.message });
    }
});

// Orders Management
router.get('/orders', async (req, res) => {
    try {
        const orders = await Order.find({ status: 'completed' })
            .populate('user', 'name email')
            .populate('product', 'title price')
            .sort({ createdAt: -1 });
        res.json(orders);
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

router.delete('/orders/:id', async (req, res) => {
    try {
        await Order.findByIdAndDelete(req.params.id);
        res.json({ message: 'Order deleted successfully' });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// --- Seller Management ---

// 1. Get all seller applications
router.get('/seller-applications', async (req, res) => {
    try {
        const apps = await SellerApplication.find()
            .populate('user', 'name email')
            .sort({ createdAt: -1 });
        res.json(apps);
    } catch (err) {
        res.status(500).json({ error: 'Server error' });
    }
});

// 2. Review seller application (Approve/Reject)
router.put('/seller-applications/:id/review', async (req, res) => {
    const { status, adminFeedback } = req.body;
    
    // Enforcement: Rejection must have feedback
    if (status === 'rejected' && (!adminFeedback || adminFeedback.trim().length < 5)) {
        return res.status(400).json({ error: 'Meaningful feedback is required for rejection.' });
    }

    try {
        const application = await SellerApplication.findById(req.params.id).populate('user', 'name email');
        if (!application) return res.status(404).json({ error: 'Application not found' });

        application.status = status;
        application.adminFeedback = adminFeedback;
        application.timeline.push({ status, note: adminFeedback || `Application ${status}` });
        await application.save();

        if (status === 'approved') {
            await User.findByIdAndUpdate(application.user._id, { 
                role: 'seller', 
                isVerifiedSeller: true,
                sellerApplicationStatus: 'approved' 
            });
        } else if (status === 'rejected') {
            await User.findByIdAndUpdate(application.user._id, { 
                sellerApplicationStatus: 'rejected' 
            });
        }

        // Email Notification
        try {
            await sendKYCStatusEmail(application.user, status === 'approved', adminFeedback);
        } catch (mailErr) {
            console.error('KYC Status Mail Error:', mailErr);
        }

        // LOG ACTION
        await new AuditLog({
            seller: application.user._id,
            type: status === 'approved' ? 'kyc_approval' : 'kyc_rejection',
            title: status === 'approved' ? 'Enterprise Access Granted' : 'KYC Protocol Failure',
            description: status === 'approved' 
                ? 'Your seller KYC application has been verified and approved.' 
                : `Your KYC application was rejected. Reason: ${adminFeedback || 'None'}`,
            severity: status === 'approved' ? 'success' : 'warning',
            metadata: { applicationId: application._id, status }
        }).save();

        res.json({ message: `Application ${status} successfully!` });
    } catch (err) {
        res.status(500).json({ error: 'Server error' });
    }
});

// 3. Get all book edit requests
router.get('/edit-requests', async (req, res) => {
    try {
        const requests = await EditRequest.find({ status: 'pending' })
            .populate('seller', 'name email')
            .populate('product', 'title price')
            .sort({ createdAt: -1 });
        res.json(requests);
    } catch (err) {
        res.status(500).json({ error: 'Server error' });
    }
});

// 4. Review edit request
router.put('/edit-requests/:id/review', async (req, res) => {
    const { status, adminFeedback } = req.body;
    try {
        const request = await EditRequest.findById(req.params.id);
        if (!request) return res.status(404).json({ error: 'Request not found' });

        request.status = status;
        request.adminFeedback = adminFeedback;
        await request.save();

        if (status === 'approved') {
            // Apply changes to product
            await Product.findByIdAndUpdate(request.product, { ...request.requestedChanges });
        }

        res.json({ message: `Edit request ${status}!` });
    } catch (err) {
        res.status(500).json({ error: 'Server error' });
    }
});

// Get all Sellers with KYC info
router.get('/sellers', async (req, res) => {
    try {
        const sellers = await User.find({ role: 'seller' }).select('-password');
        const sellerData = await Promise.all(sellers.map(async (seller) => {
            const kyc = await SellerApplication.findOne({ user: seller._id });
            return {
                ...seller.toObject(),
                kyc
            };
        }));
        res.json(sellerData);
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Freeze/Unfreeze User
router.put('/users/:id/freeze', async (req, res) => {
    const { isFrozen, frozenMessage } = req.body;
    try {
        const user = await User.findByIdAndUpdate(
            req.params.id, 
            { isFrozen, frozenMessage }, 
            { new: true }
        ).select('-password');
        
        // LOG ACTION (If seller)
        if (user.role === 'seller') {
            await new AuditLog({
                seller: user._id,
                type: isFrozen ? 'account_frozen' : 'account_active',
                title: isFrozen ? 'Strategic Asset Freeze' : 'Enterprise Access Restored',
                description: isFrozen 
                    ? `Your account has been frozen by administration. Reason: ${frozenMessage || 'Policy Violation'}`
                    : 'Your account access has been fully restored by administration.',
                severity: isFrozen ? 'danger' : 'success',
                metadata: { isFrozen, frozenMessage }
            }).save();

            // Toggle product visibility
            await Product.updateMany({ seller: user._id }, { isPublished: !isFrozen });
        }
        
        res.json({ message: `User account ${isFrozen ? 'frozen' : 'unfrozen'} successfully`, user });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Completely Remove User and all associated data
router.delete('/users/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const user = await User.findById(id);
        if (!user) return res.status(404).json({ error: 'User not found' });

        // 1. Delete associated data
        await Promise.all([
            SellerApplication.deleteMany({ user: id }),
            Product.deleteMany({ seller: id }),
            EditRequest.deleteMany({ seller: id }),
            Payout.deleteMany({ seller: id }),
            // We keep Orders for financial history, but unlink the user if necessary or keep them as-is
        ]);

        // 2. Finally delete the user
        await User.findByIdAndDelete(id);

        res.json({ message: 'User and all associated data removed successfully' });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// Admin Read/Audit Product File
router.get('/products/read/:id', async (req, res) => {
    const { id } = req.params;
    const fs = require('fs');
    try {
        const product = await Product.findById(id);
        if (!product) {
            return res.status(404).json({ message: 'Audit Error: Product record missing from database.' });
        }

        if (!product.filePath) {
            return res.status(404).json({ message: 'Audit Error: No file path associated with this product.' });
        }

        const relativePath = product.filePath; // e.g. /uploads/ebooks/file.pdf
        const serverRoot = path.join(__dirname, '..');
        const fullPath = path.join(serverRoot, relativePath);

        if (fs.existsSync(fullPath)) {
            const ext = path.extname(fullPath).toLowerCase();
            let contentType = 'application/pdf';
            if (ext === '.epub') contentType = 'application/epub+zip';
            
            res.setHeader('Content-Type', contentType);
            res.setHeader('Content-Disposition', 'inline');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            
            // Log path for server-side debugging (visible to admins in logs)
            console.log(`[Admin Audit] Serving asset: ${fullPath}`);
            
            res.sendFile(fullPath, (err) => {
                if (err) {
                    console.error("[Admin Audit SendFile Error]:", err);
                    if (!res.headersSent) {
                        res.status(500).json({ error: 'Transport Error', detail: 'Failed to stream asset to browser' });
                    }
                }
            });
        } else {
            console.warn(`[Admin Audit] System failure: File expected at ${fullPath} but was missing.`);
            res.status(404).json({ message: 'Audit Error: Ebook asset missing from physical storage.' });
        }
    } catch (err) {
        console.error("[Admin Audit Exception]:", err);
        res.status(500).json({ error: 'Audit Logic Error', detail: err.message });
    }
});

// Administrative Messaging (Direct Directive)
router.post('/messages', async (req, res) => {
    const { recipientId, topic, content, type } = req.body;
    try {
        const message = new Message({
            sender: req.user._id,
            recipient: recipientId,
            targetSeller: recipientId,
            topic,
            content,
            type: type || 'direct'
        });
        await message.save();

        // LOG ACTION
        await new AuditLog({
            seller: recipientId,
            type: 'directive_sent',
            title: 'Strategic Directive Dispatched',
            description: `Admin dispatched a new directive: "${topic || 'Direct Directive'}"`,
            severity: 'info',
            metadata: { messageId: message._id }
        }).save();

        res.status(201).json({ message: 'Directive dispatched successfully.' });
    } catch (err) {
        res.status(500).json({ error: 'Comm Failure', detail: err.message });
    }
});

// Set Custom Seller Onboarding Fee
router.put('/users/:id/custom-fee', async (req, res) => {
    const { onboardingFeeAmount } = req.body;
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ error: 'User not found' });

        user.onboardingFeeAmount = Number(onboardingFeeAmount) || 0;
        await user.save();

        // LOG ACTION
        await new AuditLog({
            seller: user._id,
            type: 'fee_adjusted',
            title: 'Custom Fee Configuration',
            description: `Admin updated custom onboarding fee to Rs. ${user.onboardingFeeAmount}`,
            severity: 'warning'
        }).save();

        res.json({ message: 'Custom financial parameters locked.', user });
    } catch (err) {
        res.status(500).json({ error: 'Fee Adjustment Error', detail: err.message });
    }
});

// Fetch Audit Log of Messages
router.get('/messages', async (req, res) => {
    try {
        const messages = await Message.find().populate('recipient', 'name email').sort({ createdAt: -1 });
        res.json(messages);
    } catch (err) {
        res.status(500).json({ error: 'Audit Retrieval Error' });
    }
});

// Fetch Pending Edit Requests
router.get('/edit-requests', verifyToken, isAdmin, async (req, res) => {
    try {
        const requests = await EditRequest.find({ status: 'pending' })
            .populate('seller', 'name email')
            .populate('product', 'title coverImage')
            .sort({ createdAt: -1 });
        res.json(requests);
    } catch (err) {
        res.status(500).json({ error: 'Sync Error' });
    }
});

// Approve/Reject Edit Request
router.put('/edit-requests/:id', verifyToken, isAdmin, async (req, res) => {
    try {
        const { status, adminFeedback } = req.body;
        const request = await EditRequest.findById(req.params.id);
        if (!request) return res.status(404).json({ error: 'Request not found.' });

        request.status = status;
        request.adminFeedback = adminFeedback;
        await request.save();

        if (status === 'approved') {
            // Automatically apply the requested changes to the product
            const updates = {};
            if (request.requestedChanges.title) updates.title = request.requestedChanges.title;
            if (request.requestedChanges.description) updates.description = request.requestedChanges.description;
            if (request.requestedChanges.category) updates.category = request.requestedChanges.category;
            if (request.requestedChanges.price) updates.price = request.requestedChanges.price;
            if (request.requestedChanges.originalPrice) updates.originalPrice = request.requestedChanges.originalPrice;

            if (Object.keys(updates).length > 0) {
                await Product.findByIdAndUpdate(request.product, updates);
            }
        }

        // LOG ACTION
        await new AuditLog({
            seller: request.seller,
            type: status === 'approved' ? 'edit_approval' : 'edit_rejection',
            title: status === 'approved' ? 'Revision Executed' : 'Revision Rejected',
            description: status === 'approved' 
                ? `Proposal for "${request.requestedChanges.title || 'asset'}" has been executed.` 
                : `Proposal for "${request.requestedChanges.title || 'asset'}" was rejected. Feedback: ${adminFeedback || 'None'}`,
            severity: status === 'approved' ? 'success' : 'warning',
            metadata: { requestId: request._id, status }
        }).save();

        // Clear the pending flag on the product
        await Product.findByIdAndUpdate(request.product, { hasPendingEdit: false });

        res.json({ message: `Request ${status} successfully.` });
    } catch (err) {
        res.status(500).json({ error: 'Review Error' });
    }
});

// Fetch All Audit Logs (Governance History)
router.get('/audit-logs', verifyToken, isAdmin, async (req, res) => {
    try {
        const logs = await AuditLog.find()
            .populate('seller', 'name email')
            .sort({ createdAt: -1 })
            .limit(100);
        res.json(logs);
    } catch (err) {
        res.status(500).json({ error: 'Audit Retrieval Error' });
    }
});

// --- Affiliate Governance ---

// 1. Fetch all Affiliate Links (Platform-wide)
router.get('/affiliate-links', async (req, res) => {
    try {
        const links = await AffiliateLink.find()
            .populate('seller', 'name email')
            .populate('product', 'title coverImage price')
            .sort({ createdAt: -1 });
        res.json(links);
    } catch (err) {
        res.status(500).json({ error: 'Governance Retrieval Error', detail: err.message });
    }
});

// 2. Update Affiliate Quotas
router.put('/settings/affiliate-limits', async (req, res) => {
    const { maxSellerLinks, maxProductLinks } = req.body;
    try {
        await Promise.all([
            Setting.findOneAndUpdate({ key: 'max_affiliate_links_per_seller' }, { value: maxSellerLinks.toString() }, { upsert: true }),
            Setting.findOneAndUpdate({ key: 'max_affiliate_links_per_product' }, { value: maxProductLinks.toString() }, { upsert: true })
        ]);
        res.json({ message: 'Affiliate quotas updated successfully' });
    } catch (err) {
        res.status(500).json({ error: 'Config Error', detail: err.message });
    }
});

// 3. Delete Single Affiliate Link
router.delete('/affiliate-links/:id', async (req, res) => {
    try {
        await AffiliateLink.findByIdAndDelete(req.params.id);
        res.json({ message: 'Affiliate track removed.' });
    } catch (err) {
        res.status(500).json({ error: 'Deletion Failure' });
    }
});

// 4. Purge All Affiliate Links
router.delete('/affiliate-links-purge-all', async (req, res) => {
    try {
        await AffiliateLink.deleteMany({});
        res.json({ message: 'All marketplace tracks purged.' });
    } catch (err) {
        res.status(500).json({ error: 'Purge Failure' });
    }
});

// --- Payout Governance ---

// 1. Fetch all payouts
router.get('/payouts', async (req, res) => {
    try {
        const payouts = await Payout.find()
            .populate('seller', 'name email bankDetails')
            .sort({ createdAt: -1 });
        res.json(payouts);
    } catch (err) {
        res.status(500).json({ error: 'Payout Retrieval Failure' });
    }
});

// 2. Mark Payout as Completed & Notify
router.put('/payouts/:id/complete', async (req, res) => {
    const { sendPayoutNotificationEmail } = require('../utils/mailer');
    try {
        const payout = await Payout.findById(req.params.id).populate('seller');
        if (!payout) return res.status(404).json({ error: 'Payout record missing.' });

        payout.status = 'completed';
        payout.adminConfirmed = true;
        payout.auditLog.push({
            action: 'completed',
            user: req.user._id,
            details: 'Payout processed and confirmed via bank transfer.'
        });
        await payout.save();

        // Email Notification
        await sendPayoutNotificationEmail(payout.seller, payout.netPayout, 'completed');

        // Platform Audit
        await new AuditLog({
            seller: payout.seller._id,
            type: 'payout_completed',
            title: 'Settlement Finalized',
            description: `Rs. ${payout.netPayout} has been successfully distributed to the seller.`,
            severity: 'success'
        }).save();

        res.json({ message: 'Payout finalized.' });
    } catch (err) {
        res.status(500).json({ error: 'Process Error', detail: err.message });
    }
});

module.exports = router;
