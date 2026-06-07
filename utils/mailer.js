const nodemailer = require('nodemailer');
require('dotenv').config();
const Setting = require('../models/Setting');

const checkMailSetting = async (key) => {
    try {
        const setting = await Setting.findOne({ key });
        // Assume default is true if missing
        if (!setting) return true; 
        return setting.value === 'true' || setting.value === true;
    } catch (err) {
        return true;
    }
};

// Standard SMTP Configuration
// Ensure to add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS to your .env file
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.ethereal.email',
    port: process.env.SMTP_PORT || 587,
    auth: {
        user: process.env.SMTP_USER || 'mock_user',
        pass: process.env.SMTP_PASS || 'mock_pass'
    }
});

/**
 * Generic email sender
 */
const sendMail = async (to, subject, htmlContent) => {
    try {
        if (!process.env.SMTP_USER) {
            console.log(`[MAIL MOCK] To: ${to} | Subject: ${subject}`);
            return true;
        }

        const info = await transporter.sendMail({
            from: `"Eesell Platform" <${process.env.SMTP_USER}>`,
            to,
            subject,
            html: htmlContent,
        });

        console.log(`[MAIL SENT] ${info.messageId}`);
        return true;
    } catch (error) {
        console.error('[MAIL ERROR]', error);
        return false;
    }
};

/**
 * Order Confirmation & Invoice Email
 */
const sendOrderInvoiceEmail = async (user, order, product) => {
    const isEnabled = await checkMailSetting('mail_enable_invoices');
    if (!isEnabled) {
        console.log('[MAIL OVERRIDE] Invoice mails are toggled OFF.');
        return false;
    }

    const isPDF = order.productFormat === 'pdf' ? 'Permanently Downloadable PDF' : 'Interactive Digital Access';
    const html = `
        <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
            <h2 style="color: #2fb763; margin-bottom: 10px;">Payment Verified & Access Granted!</h2>
            <p>Hi ${user.name},</p>
            <p>Your transaction holds secure. Your access to <strong>${product.title}</strong> has been instantly provisioned.</p>
            
            <div style="background-color: #f8fafc; padding: 15px; border-radius: 8px; margin: 20px 0;">
                <h3 style="margin-top: 0; color: #1e2e4f;">Official Invoice Receipt</h3>
                <p><strong>Order ID:</strong> ${order._id}</p>
                <p><strong>Total Paid:</strong> ₹${order.amount}</p>
                <p><strong>Asset Format:</strong> ${isPDF}</p>
                <p><strong>Payment Strategy:</strong> Razorpay Gateway</p>
                <p><strong>Date:</strong> ${new Date(order.createdAt).toLocaleDateString()}</p>
            </div>
            
            <p>You can access your asset anytime by navigating to your Library via your Dashboard.</p>
            <p style="color: #64748b; font-size: 0.8rem; margin-top: 30px;">This serves as a valid GST-compliant digital invoice for software assets.</p>
        </div>
    `;
    return await sendMail(user.email, `Invoice & Digital Access: ${product.title}`, html);
};

/**
 * KYC Approval Status
 */
const sendKYCStatusEmail = async (user, isApproved, feedback = '') => {
    const isEnabled = await checkMailSetting('mail_enable_kyc');
    if (!isEnabled) {
        console.log('[MAIL OVERRIDE] KYC notification mails are toggled OFF.');
        return false;
    }

    const title = isApproved ? 'Seller Onboarding Verified' : 'Application Rejection Protocol';
    const color = isApproved ? '#10b981' : '#ef4444';
    
    let content = isApproved 
        ? `<p>Congratulations ${user.name}, your application file has been validated and fully approved! You now have unrestricted Seller Dashboard clearance to list premium assets.</p>`
        : `<p>Dear ${user.name}, your Seller Application has encountered procedural rejection. Please review the specific compliance flags listed below:</p>
           <blockquote style="border-left: 4px solid #ef4444; padding-left: 15px; margin: 20px 0; font-style: italic; color: #64748b;">"${feedback}"</blockquote>
           <p>Contact the administrators through your dashboard to adjust your identity dossier.</p>`;

    const html = `
        <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
            <h2 style="color: ${color}; margin-bottom: 10px;">${title}</h2>
            ${content}
        </div>
    `;
    return await sendMail(user.email, `Eesell Seller Portal: ${title}`, html);
};

/**
 * Payout Cycle Notifications
 */
const sendPayoutNotificationEmail = async (user, amount, status, explanation = "") => {
    const isEnabled = await checkMailSetting('mail_enable_payouts');
    if (!isEnabled) {
        console.log('[MAIL OVERRIDE] Payout notification mails are toggled OFF.');
        return false;
    }

    const title = status === 'completed' ? 'Revenue Distribution Finalized' : 'Debt Restriction Active';
    const html = `
        <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
            <h2 style="color: #1e2e4f; margin-bottom: 10px;">${title}</h2>
            <p>Hi ${user.name},</p>
            ${status === 'completed' 
                ? `<p>Your platform revenue withdrawal of <strong>₹${amount}</strong> has cleared the cycle and been dispatched via your linked settlement accounts.</p>`
                : `<p>A debt restriction block or system action intercepted the standard distribution for your account:</p>
                   <p style="color: #64748b; font-size: 0.9rem;">${explanation}</p>`
            }
        </div>
    `;
    return await sendMail(user.email, `Marketplace Payout Status`, html);
};

module.exports = {
    sendMail,
    sendOrderInvoiceEmail,
    sendKYCStatusEmail,
    sendPayoutNotificationEmail
};
