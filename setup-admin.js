const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('./models/User');
require('dotenv').config();

const connectDB = async () => {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log('MongoDB Connected for Admin Setup');
    } catch (err) {
        console.error('Connection failed', err);
        process.exit(1);
    }
};

const setupAdmin = async () => {
    await connectDB();
    const email = process.env.ADMIN_EMAIL || "vikas_0902@eesell.com";
    const password = process.env.ADMIN_PASS || "159Vikas@02";

    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        await User.findOneAndUpdate(
            { email },
            { name: "Admin User", email, password: hashedPassword, role: 'admin' },
            { upsert: true, new: true }
        );
        console.log(`Admin user ensured: ${email}`);
        process.exit();
    } catch (err) {
        console.error("Admin setup failed", err);
        process.exit(1);
    }
};

setupAdmin();
