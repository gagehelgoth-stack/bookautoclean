// Sends email through Resend (https://resend.com). Set RESEND_API_KEY and MAIL_FROM_ADDRESS
// (an address on a domain you verified with Resend, such as hello@bookautoclean.com).
let override = null;

const notReady = () => { const e = new Error('Email sending is not set up yet'); e.status = 503; return e; };
const ready = () => !!override || !!(process.env.RESEND_API_KEY && process.env.MAIL_FROM_ADDRESS);

// messages: [{ to, subject, html, text, fromName, replyTo, headers }]; opts: { idempotencyKey }. Returns { ok: boolean }.
async function sendBatch(messages, opts = {}) {
    if (override) return override(messages, opts);
    if (!ready()) throw notReady();
    const from = n => `${String(n || 'Book Auto Clean').replace(/[<>"\r\n]/g, '').slice(0, 60)} via Book Auto Clean <${process.env.MAIL_FROM_ADDRESS}>`;
    const res = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json',
            // Same key = same send: if we retry after a crash, Resend will not email people twice
            ...(opts.idempotencyKey && { 'Idempotency-Key': String(opts.idempotencyKey).slice(0, 256) }) },
        body: JSON.stringify(messages.map(m => ({
            from: from(m.fromName), to: [m.to], subject: m.subject, html: m.html, text: m.text,
            ...(m.replyTo && { reply_to: m.replyTo }), ...(m.headers && { headers: m.headers })
        })))
    });
    return { ok: res.ok };
}

module.exports = { sendBatch, ready, _setSender: fn => { override = fn; } };
