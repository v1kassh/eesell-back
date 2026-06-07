const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

const generateInvoice = (order, user, product, filePath) => {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ 
            margin: 50,
            size: 'A4',
            info: {
                Title: `Invoice - ${order._id}`,
                Author: 'Eesell'
            }
        });

        const stream = fs.createWriteStream(filePath);
        doc.pipe(stream);

        // Header Section
        doc.fillColor('#1e2e4f')
           .font('Helvetica-Bold')
           .fontSize(28)
           .text('Eesell', 50, 50);

        doc.fillColor('#444')
           .font('Helvetica')
           .fontSize(10)
           .text('PREMIUM EBOOK ASSETS', 50, 85);

        doc.fillColor('#1e2e4f')
           .font('Helvetica-Bold')
           .fontSize(20)
           .text('INVOICE', 400, 50, { align: 'right' });

        doc.fillColor('#777')
           .font('Helvetica')
           .fontSize(10)
           .text(`Invoice #: INV-${order._id.toString().slice(-8).toUpperCase()}`, 400, 75, { align: 'right' })
           .text(`Issue Date: ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })}`, 400, 90, { align: 'right' });

        // Bill To Section
        doc.moveTo(50, 130).lineTo(545, 130).stroke('#eee');

        doc.fillColor('#1e2e4f')
           .font('Helvetica-Bold')
           .fontSize(12)
           .text('BILL TO:', 50, 150);

        doc.fillColor('#333')
           .font('Helvetica-Bold')
           .fontSize(11)
           .text(user.name, 50, 170);

        doc.fillColor('#666')
           .font('Helvetica')
           .fontSize(10)
           .text(user.email, 50, 185);

        // Payment Status Badge
        doc.roundedRect(400, 150, 145, 30, 4)
           .fill('#f0fdf4');
        doc.fillColor('#166534')
           .font('Helvetica-Bold')
           .fontSize(10)
           .text('STATUS: PAID', 400, 160, { width: 145, align: 'center' });

        // Product Table Header
        const tableTop = 240;
        doc.rect(50, tableTop, 495, 30).fill('#f8fafc');
        
        doc.fillColor('#1e2e4f')
           .font('Helvetica-Bold')
           .fontSize(10)
           .text('ITEM DESCRIPTION', 65, tableTop + 10);
        
        doc.text('QTY', 300, tableTop + 10, { width: 50, align: 'right' });
        doc.text('UNIT PRICE', 360, tableTop + 10, { width: 80, align: 'right' });
        doc.text('TOTAL', 450, tableTop + 10, { width: 80, align: 'right' });

        // Product Rows logic
        let currentY = tableTop + 45;
        const basePrice = parseFloat(product.price);
        const totalAmount = parseFloat(order.amount);
        const markup = totalAmount - basePrice;

        // Row 1: The Product
        doc.fillColor('#333')
           .font('Helvetica')
           .fontSize(10)
           .text(product.title, 65, currentY);

        doc.text('1', 300, currentY, { width: 50, align: 'right' });
        doc.text(`${basePrice.toFixed(2)} INR`, 360, currentY, { width: 80, align: 'right' });
        doc.text(`${basePrice.toFixed(2)} INR`, 450, currentY, { width: 80, align: 'right' });

        // Row 2: The PDF Markup (If applicable)
        if (markup > 0) {
            currentY += 25;
            doc.fillColor('#666')
               .fontSize(9)
               .text('PDF Ownership & Lifetime Access Premium', 65, currentY);
            
            doc.text('1', 300, currentY, { width: 50, align: 'right' });
            doc.text(`${markup.toFixed(2)} INR`, 360, currentY, { width: 80, align: 'right' });
            doc.text(`${markup.toFixed(2)} INR`, 450, currentY, { width: 80, align: 'right' });
        }

        // Totals Section
        const totalsY = Math.max(currentY + 50, tableTop + 100);
        doc.moveTo(350, totalsY).lineTo(545, totalsY).stroke('#eee');

        doc.fillColor('#666')
           .font('Helvetica')
           .fontSize(11)
           .text('Subtotal:', 350, totalsY + 20);
        doc.fillColor('#333')
           .text(`${totalAmount.toFixed(2)} INR`, 450, totalsY + 20, { width: 80, align: 'right' });

        doc.fillColor('#1e2e4f')
           .font('Helvetica-Bold')
           .fontSize(13)
           .text('Amount Paid:', 350, totalsY + 50);
        doc.text(`${totalAmount.toFixed(2)} INR`, 450, totalsY + 50, { width: 80, align: 'right' });

        // Footer Section
        const footerY = 720;
        doc.moveTo(50, footerY).lineTo(545, footerY).stroke('#eee');

        doc.fillColor('#777')
           .font('Helvetica')
           .fontSize(10)
           .text('Thank you for choosing Eesell!', 50, footerY + 20, { align: 'center' });
        
        doc.fontSize(8)
           .text('This is a computer-generated invoice. No signature is required.', 50, footerY + 35, { align: 'center' });
        
        doc.fillColor('#1e2e4f')
           .font('Helvetica-Bold')
           .text('www.eesell.com', 50, footerY + 55, { align: 'center', link: 'https://eesell.com' });

        doc.end();

        stream.on('finish', () => resolve(filePath));
        stream.on('error', (err) => reject(err));
    });
};

module.exports = { generateInvoice };
