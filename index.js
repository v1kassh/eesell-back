const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const bodyParser = require('body-parser');
const fileUpload = require('express-fileupload');
const path = require('path');
const connectDB = require('./db');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 5000;

// Connect to Database
connectDB();

// Rate Limiting (Conditional - Disabled in Dev for rapid testing)
if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1); // Trust the proxy load balancer (e.g. Render) to resolve client IP correctly
    const limiter = rateLimit({
        windowMs: 15 * 60 * 1000, 
        max: 100, 
        message: { error: 'Too many requests from this IP, please try again after 15 minutes' }
    });
    app.use('/api/', limiter);
}

// Global CORS (Permissive in Dev)
app.use(cors()); 

// Security Headers for Google Auth
app.use((req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
});

// Debug Middleware (Development Only - Minimal in Prod)
app.use((req, res, next) => {
    if (process.env.NODE_ENV !== 'production') {
        console.log(`${req.method} ${req.url}`);
    }
    next();
});

// Middleware
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(fileUpload({ createParentPath: true }));

// Serve static files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/invoices', express.static(path.join(__dirname, 'invoices')));

// Routes
const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const orderRoutes = require('./routes/orders');
const adminRoutes = require('./routes/admin');
const settingsRoutes = require('./routes/settings');
const analyticsRoutes = require('./routes/analytics');
const couponRoutes = require('./routes/coupons');
const sellerRoutes = require('./routes/seller');
const affiliateRoutes = require('./routes/affiliate');

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/coupons', couponRoutes);
app.use('/api/seller', sellerRoutes);
app.use('/api/affiliate', affiliateRoutes);

app.get('/', (req, res) => {
    res.send('Eesell API is running');
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ error: 'Something went wrong!', detail: err.message });
});

app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
});
