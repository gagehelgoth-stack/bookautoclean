// Signs tracking and unsubscribe links so nobody can forge or guess them.
const crypto = require('crypto');

const secret = () => process.env.JWT_SECRET || 'test';
const sign = (...parts) => crypto.createHmac('sha256', secret()).update(parts.join('.')).digest('base64url').slice(0, 22);
const verify = (sig, ...parts) => {
    const a = Buffer.from(String(sig)), b = Buffer.from(sign(...parts));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const publicBase = () => (process.env.PUBLIC_API_URL || '').replace(/\/$/, '');

module.exports = { sign, verify, publicBase };
