const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const { rateLimit } = require('express-rate-limit');
const mongoose = require('mongoose');
require('dotenv').config({ path: '../.env' });

// Refuse to start without a strong signing secret: sign-in tokens depend on it
if (process.env.NODE_ENV !== 'test' && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
    console.error('JWT_SECRET must be set to a random value of at least 32 characters.');
    process.exit(1);
}

const connectDB = require('./config/database');

// Initialize Express
const app = express();

// The API runs behind a hosting proxy, so trust it for the real client IP (needed by rate limits)
app.set('trust proxy', 1);

// Connect to MongoDB (not when running tests)
if (process.env.NODE_ENV !== 'test') {
    connectDB();
}

// Security headers
app.use(helmet());

// Only the Book Auto Clean site may call the API from a browser
const siteUrl = process.env.SITE_URL || 'http://localhost:3000';
const allowedOrigins = new Set([siteUrl]);
try {
    const u = new URL(siteUrl);
    allowedOrigins.add(u.hostname.startsWith('www.') ? `${u.protocol}//${u.hostname.slice(4)}` : `${u.protocol}//www.${u.hostname}`);
} catch (e) { /* SITE_URL is not a full URL; use as given */ }
app.use(cors({
    origin: (origin, cb) => cb(null, !origin || allowedOrigins.has(origin)),
    credentials: true
}));

// Stripe webhook needs the raw body to verify the signature, so it comes before the JSON parser
app.post('/api/billing/webhook', express.raw({ type: 'application/json', limit: '1mb' }), require('./routes/billing').webhook);

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
if (process.env.NODE_ENV !== 'test') app.use(morgan('dev'));

// Rate limits: a general one, and a strict one for sign-up and sign-in (stops password guessing)
const msg = { success: false, error: 'Too many requests. Please wait a few minutes and try again.' };
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false, message: msg }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: msg });

// Routes
app.use('/api/auth', authLimiter, require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/detailers', require('./routes/detailers'));
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/sites', require('./routes/sites'));
app.use('/api/media', require('./routes/media'));
app.use('/api/billing', require('./routes/billing'));
app.use('/api/contacts', require('./routes/contacts'));
app.use('/api/campaigns', require('./routes/campaigns'));
app.use('/api/links', require('./routes/links'));

// Tracked links and unsubscribe pages (public)
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false, message: 'Too many requests' }), require('./routes/tracking'));

// Published detailer websites
app.use('/s', require('./routes/sites').publicRouter);

// Health check route
app.get('/api/health', (req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({
        success: connected,
        message: 'Book Auto Clean API',
        timestamp: new Date().toISOString(),
        database: connected ? 'Connected' : 'Not connected'
    });
});

// Root route
app.get('/', (req, res) => {
    res.json({
        message: 'Welcome to Book Auto Clean API',
        version: '1.1.0',
        endpoints: {
            auth: '/api/auth',
            users: '/api/users',
            detailers: '/api/detailers',
            bookings: '/api/bookings',
            sites: '/api/sites',
            health: '/api/health'
        }
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: 'Route not found'
    });
});

// Error handling middleware (never leaks internals in production)
app.use((err, req, res, next) => {
    console.error('Error:', err);
    const status = err.status || 500;
    res.status(status).json({
        success: false,
        error: status === 500 && process.env.NODE_ENV === 'production' ? 'Server Error' : (err.message || 'Server Error'),
        ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
    });
});

// Start server (skipped when the file is imported by tests)
if (require.main === module) {
    const PORT = process.env.PORT || 5000;
    const emailSender = require('./services/campaignSender');
    const server = app.listen(PORT, () => {
        emailSender.start(); // finishes any email blasts that were interrupted by a restart
        console.log(`Server running on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
        console.log(`CORS enabled for: ${[...allowedOrigins].join(', ')}`);
    });

    process.on('SIGTERM', () => {
        console.log('SIGTERM received: closing HTTP server');
        emailSender.stop(); // stop starting new batches; the next server picks the send up
        server.close(() => console.log('HTTP server closed'));
    });
}

module.exports = app;
