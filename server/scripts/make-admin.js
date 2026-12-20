// Usage (from the server folder):  node scripts/make-admin.js you@example.com
// Gives an existing account the admin role. Admins can approve detailer listings.
require('dotenv').config({ path: '../.env' });
const mongoose = require('mongoose');
const { User } = require('../models');

(async () => {
    const email = (process.argv[2] || '').trim().toLowerCase();
    if (!email) {
        console.error('Usage: node scripts/make-admin.js you@example.com');
        process.exit(1);
    }
    await mongoose.connect(process.env.MONGODB_URI);
    const user = await User.findOneAndUpdate({ email }, { role: 'admin' }, { new: true });
    console.log(user ? `${user.email} is now an admin.` : `No account found for ${email}. Sign up on the site first.`);
    await mongoose.disconnect();
    process.exit(user ? 0 : 1);
})().catch(err => {
    console.error(err.message);
    process.exit(1);
});
