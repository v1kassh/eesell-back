const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const OTP = require('../models/OTP');
const nodemailer = require('nodemailer');

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// Google OAuth Login/Register
router.post('/google-login', async (req, res) => {
    const { idToken } = req.body;
    try {
        const ticket = await client.verifyIdToken({
            idToken,
            audience: process.env.GOOGLE_CLIENT_ID
        });
        const payload = ticket.getPayload();
        const { sub: googleId, email, name, picture } = payload;

        let user = await User.findOne({ email });

        if (!user) {
            user = new User({ name, email, googleId, role: 'user' });
            await user.save();
        } else if (!user.googleId) {
            user.googleId = googleId;
            await user.save();
        }

        if (user.isFrozen) {
            return res.status(403).json({ 
                isFrozen: true,
                message: user.frozenMessage || 'Your account has been temporarily suspended by the administration.' 
            });
        }

        const token = jwt.sign(
            { id: user._id, email: user.email, role: user.role, name: user.name },
            process.env.JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.json({ token, user: { id: user._id, name: user.name, email: user.email, role: user.role } });
    } catch (err) {
        res.status(400).json({ error: 'Google authentication failed', detail: err.message });
    }
});

// Helper to get SMTP Transporter with latest env variables
const getTransporter = () => {
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
        throw new Error('SMTP configuration is missing in environment variables');
    }
    
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || '587'),
        secure: parseInt(process.env.SMTP_PORT || '587') === 465,
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        },
        tls: {
            rejectUnauthorized: false
        }
    });
};

// @route   POST /api/auth/send-otp
// @desc    Generate and send OTP to user email
router.post('/send-otp', async (req, res) => {
    const { email } = req.body;
    try {
        // Check if user already exists
        const userExists = await User.findOne({ email });
        if (userExists) {
            return res.status(400).json({ message: 'User already exists' });
        }

        // Generate 6-digit OTP
        const otp = Math.floor(100000 + Math.random() * 900000).toString();

        // Save to temporary OTP collection
        try {
            await OTP.findOneAndUpdate(
                { email }, 
                { otp, type: 'registration', createdAt: Date.now() }, 
                { upsert: true, new: true }
            );
        } catch (dbErr) {
            console.error('DATABASE ERROR SAVING OTP:', dbErr);
            throw new Error(`Database error: ${dbErr.message}`);
        }

        // Send Email
        const mailOptions = {
            from: `"Eesell" <${process.env.SMTP_USER}>`,
            to: email,
            subject: 'Your Verification Code - Eesell',
            html: `
                <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; color: #1e293b; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
                    <h2 style="color: #1e2e4f; margin-top: 0;">Verify your email</h2>
                    <p>Hello,</p>
                    <p>Your verification code for <strong>Eesell</strong> is below. It will expire in 10 minutes.</p>
                    <div style="background: #f8fafc; padding: 20px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 5px; color: #2fb763; border-radius: 6px; margin: 20px 0;">
                        ${otp}
                    </div>
                    <p style="font-size: 13px; color: #64748b; margin-bottom: 0;">If you didn't request this code, you can safely ignore this email.</p>
                </div>
            `
        };

        try {
            const transporter = getTransporter();
            await transporter.sendMail(mailOptions);
            console.log(`OTP EMAIL SENT TO: ${email}`);
            res.json({ message: 'Verification code sent to your email' });
        } catch (mailErr) {
            console.error('SMTP ERROR:', mailErr);
            throw new Error(`Email delivery failed: ${mailErr.message}`);
        }
    } catch (err) {
        console.error('OTP SEND FINAL ERROR:', err);
        res.status(500).json({ error: 'Failed to send verification code', detail: err.message });
    }
});

// @route   POST /api/auth/register-verify
// @desc    Verify OTP and create user
router.post('/register-verify', async (req, res) => {
    const { name, email, password, otp } = req.body;
    try {
        // Verify OTP
        const otpRecord = await OTP.findOne({ email, otp, type: 'registration' });
        if (!otpRecord) return res.status(400).json({ message: 'Invalid or expired verification code' });

        // Clean up OTP record
        await OTP.deleteOne({ email });

        // Check again if user exists (to prevent race conditions)
        const userExists = await User.findOne({ email });
        if (userExists) return res.status(400).json({ message: 'User already exists' });

        // Hash password and create user
        const hashedPassword = await bcrypt.hash(password, 10);
        const user = new User({ name, email, password: hashedPassword, role: 'user' });
        await user.save();

        // Send Welcome Email
        try {
            const transporter = getTransporter();
            await transporter.sendMail({
                from: `"Eesell" <${process.env.SMTP_USER}>`,
                to: email,
                subject: 'Welcome to Eesell!',
                html: `
                    <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; color: #1e293b; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
                        <h2 style="color: #1e2e4f; margin-top: 0;">Welcome, ${name}!</h2>
                        <p>Your account has been successfully created on <strong>Eesell</strong>.</p>
                        <div style="margin: 25px 0;">
                            <a href="${process.env.CLIENT_URL || 'http://localhost:5173'}/login" style="background: #1e2e4f; color: white; padding: 12px 25px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Log In Now</a>
                        </div>
                        <p style="font-size: 13px; color: #64748b; margin-top: 30px; border-top: 1px solid #e2e8f0; padding-top: 15px;">
                            Thanks for joining our community!<br/>The Eesell Team
                        </p>
                    </div>
                `
            });
            console.log(`WELCOME EMAIL SENT TO: ${email}`);
        } catch (mailErr) {
            console.error('WELCOME MAIL ERROR:', mailErr);
            // Non-blocking mail failure
        }

        // Sign token to auto-login after register
        const token = jwt.sign(
            { id: user._id, email: user.email, role: user.role, name: user.name },
            process.env.JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.status(201).json({ 
            token, 
            user: { id: user._id, name: user.name, email: user.email, role: user.role },
            message: 'Account verified successfully' 
        });
    } catch (err) {
        res.status(500).json({ error: 'Registration failed', detail: err.message });
    }
});

// Traditional Login
router.post('/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const cleanEmail = typeof email === 'string' ? email : '';
        const user = await User.findOne({ email: cleanEmail });
        if (!user) return res.status(401).json({ message: 'Invalid credentials' });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(401).json({ message: 'Invalid credentials' });

        if (user.isFrozen) {
            return res.status(403).json({ 
                isFrozen: true,
                message: user.frozenMessage || 'Your account has been temporarily suspended by the administration.' 
            });
        }

        const token = jwt.sign(
            { id: user._id, email: user.email, role: user.role, name: user.name },
            process.env.JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.json({ token, user: { id: user._id, name: user.name, email: user.email, role: user.role } });
    } catch (err) {
        res.status(500).json({ error: 'Server error', detail: err.message });
    }
});

// @route   POST /api/auth/forgot-password-otp
// @desc    Send OTP for password reset
router.post('/forgot-password-otp', async (req, res) => {
    const { email } = req.body;
    try {
        const user = await User.findOne({ email });
        if (!user) return res.status(404).json({ message: 'User with this email not found' });

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        await OTP.findOneAndUpdate(
            { email }, 
            { otp, type: 'password_reset', createdAt: Date.now() }, 
            { upsert: true, new: true }
        );

        const transporter = getTransporter();
        await transporter.sendMail({
            from: `"Eesell" <${process.env.SMTP_USER}>`,
            to: email,
            subject: 'Password Reset Code - Eesell',
            html: `
                <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; color: #1e293b; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
                    <h2 style="color: #1e2e4f; margin-top: 0;">Reset your password</h2>
                    <p>Use the code below to reset your <strong>Eesell</strong> password. It will expire in 10 minutes.</p>
                    <div style="background: #f8fafc; padding: 20px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 5px; color: #1e2e4f; border-radius: 6px; margin: 20px 0;">
                        ${otp}
                    </div>
                </div>
            `
        });
        res.json({ message: 'Reset code sent to your email' });
    } catch (err) {
        res.status(500).json({ error: 'Failed to send reset code', detail: err.message });
    }
});

// @route   POST /api/auth/reset-password
// @desc    Verify OTP and reset password
router.post('/reset-password', async (req, res) => {
    const { email, otp, newPassword } = req.body;
    try {
        const otpRecord = await OTP.findOne({ email, otp, type: 'password_reset' });
        if (!otpRecord) return res.status(400).json({ message: 'Invalid or expired verification code' });

        const user = await User.findOne({ email });
        if (!user) return res.status(404).json({ message: 'User not found' });

        const hashedPassword = await bcrypt.hash(newPassword, 10);
        user.password = hashedPassword;
        await user.save();

        await OTP.deleteOne({ email, type: 'password_reset' });

        res.json({ message: 'Password has been reset successfully' });
    } catch (err) {
        res.status(500).json({ error: 'Failed to reset password', detail: err.message });
    }
});

module.exports = router;
