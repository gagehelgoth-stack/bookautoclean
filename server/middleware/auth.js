const jwt = require('jsonwebtoken');
const { User } = require('../models');

function signToken(user) {
    return jwt.sign(
        { id: user._id.toString() },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: process.env.JWT_EXPIRES || '7d' }
    );
}

function fail(res, status, error) {
    return res.status(status).json({ success: false, error });
}

// Requires a valid "Authorization: Bearer <token>" header.
// The user's role is always read fresh from the database, never from the token.
async function protect(req, res, next) {
    try {
        const header = req.headers.authorization || '';
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
        if (!token) return fail(res, 401, 'Please sign in to continue');

        let decoded;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
        } catch (e) {
            return fail(res, 401, 'Your session has expired. Please sign in again');
        }

        const user = await User.findById(decoded.id);
        if (!user || !user.isActive) return fail(res, 401, 'Please sign in to continue');

        req.user = user;
        next();
    } catch (error) {
        console.error('Auth error:', error);
        return fail(res, 500, 'Server error');
    }
}

// Use after protect: authorize('admin'), authorize('customer', 'admin'), ...
function authorize(...roles) {
    return (req, res, next) => {
        if (!req.user || !roles.includes(req.user.role)) {
            return fail(res, 403, 'You do not have permission to do that');
        }
        next();
    };
}

module.exports = { signToken, protect, authorize };
