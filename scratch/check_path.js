const mongoose = require('mongoose');
require('dotenv').config();
const Product = require('../models/Product');

async function checkProduct() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        const product = await Product.findById('69d9550fe1fc1873dc283050');
        if (product) {
            console.log('--- PRODUCT FOUND ---');
            console.log('ID:', product._id);
            console.log('Title:', product.title);
            console.log('FilePath:', product.filePath);
        } else {
            console.log('Product NOT found in DB');
        }
    } catch (err) {
        console.error('Error:', err);
    } finally {
        await mongoose.connection.close();
    }
}

checkProduct();
