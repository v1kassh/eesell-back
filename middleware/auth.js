const jwt = require('jsonwebtoken');
require('dotenv').config();

const User = require('../models/User');

const verifyToken = async (req, res, next) => {
    let token = req.headers['authorization'] || req.query.token;
    if (!token) return res.status(401).json({ message: 'Unauthorized' });

    if (token.startsWith('Bearer ')) {
        token = token.split(' ')[1];
    }
    
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        
        // Security check: Verify if account is still active/frozen
        const foundUser = await User.findById(decoded.id || decoded._id);
        if (!foundUser) {
            return res.status(401).json({ message: 'User non-existent' });
        }

        if (foundUser.isFrozen) {
            return res.status(403).json({ 
                isFrozen: true,
                message: foundUser.frozenMessage || 'Your account is suspended. Please contact administration.' 
            });
        }

        req.user = foundUser;
        next();
    } catch (err) {
        return res.status(403).json({ message: 'Invalid Token' });
    }
};

const isNotFrozen = (req, res, next) => {
    if (req.user && req.user.isFrozen) {
        return res.status(403).json({ 
            isFrozen: true,
            message: req.user.frozenMessage || 'Your account is suspended. Please clear your dues.' 
        });
    }
    next();
};

const isAdmin = (req, res, next) => {
    if (req.user && req.user.role === 'admin') {
        next();
    } else {
        return res.status(403).json({ message: 'Access Denied: Admin role required' });
    }
};

const isSeller = (req, res, next) => {
    if (req.user && req.user.role === 'seller') {
        next();
    } else {
        return res.status(403).json({ message: 'Access Denied: Seller role required' });
    }
};

const isSellerOrAdmin = (req, res, next) => {
    if (req.user && (req.user.role === 'seller' || req.user.role === 'admin')) {
        next();
    } else {
        return res.status(403).json({ message: 'Access Denied: Restricted access' });
    }
};

module.exports = { verifyToken, isAdmin, isSeller, isSellerOrAdmin, isNotFrozen };
