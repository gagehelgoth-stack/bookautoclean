process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.SITE_URL = 'https://bookautoclean.com';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fake';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../server');
const { User, Detailer, Site } = require('../models');
const { signToken } = require('../middleware/auth');
const billing = require('../routes/billing');
const { isLive, isPaid, isPausedAt, liveFilter, addMonths } = require('../services/liveBilling');

const id = () => new mongoose.Types.ObjectId();
const chain = r => { const c = { select: () => c, then: (a, b) => Promise.resolve(r).then(a, b) }; return c; };
const user = { _id: id(), name: 'Dan', email: 'dan@x.com', role: 'detailer', isActive: true };
User.findById = async () => user;
const auth = { Authorization: `Bearer ${signToken(user)}` };

const PERIOD_END = Math.floor(Date.UTC(2027, 0, 15) / 1000);  // Jan 15 2027
const detailer = (billingExtra = {}) => ({ _id: id(), userId: user._id, status: 'approved', businessName: 'D',
    billing: { subscriptionId: 'sub_1', stripeCustomerId: 'cus_1', subscriptionStatus: 'active', ...billingExtra } });
const mkStripe = sub => {
    const calls = { update: [], cancel: [] };
    billing._setStripe({ subscriptions: {
        retrieve: async () => sub,
        update: async (i, a) => { calls.update.push([i, a]); return sub; },
        cancel: async i => { calls.cancel.push(i); return sub; }
    } });
    return calls;
};
const baseSub = (o = {}) => ({ id: 'sub_1', status: 'active', current_period_end: PERIOD_END, cancel_at_period_end: false, pause_collection: null, ...o });
const withDb = (d, fn) => async () => {
    const od = Detailer.findOne, ou = Detailer.updateOne; const writes = [];
    Detailer.findOne = async () => d; Detailer.updateOne = async (f, u) => { writes.push(u); };
    try { await fn(writes); } finally { Detailer.findOne = od; Detailer.updateOne = ou; }
};

test('rules: live means paid and not inside a paused stretch', () => {
    const now = new Date('2027-02-01T00:00:00Z');
    const b = o => ({ subscriptionStatus: 'active', ...o });
    assert.equal(isLive(b(), now), true);
    assert.equal(isLive(b({ subscriptionStatus: 'past_due' }), now), false);
    assert.equal(isLive({ comped: true, subscriptionStatus: 'none' }, now), true);
    // pause scheduled for later: still live; in progress: hidden; finished: live again
    assert.equal(isLive(b({ pauseStartsAt: new Date('2027-02-10'), pauseResumesAt: new Date('2027-04-10') }), now), true);
    assert.equal(isLive(b({ pauseStartsAt: new Date('2027-01-10'), pauseResumesAt: new Date('2027-03-10') }), now), false);
    assert.equal(isPausedAt(b({ pauseStartsAt: new Date('2027-01-10'), pauseResumesAt: new Date('2027-03-10') }), now), true);
    assert.equal(isLive(b({ pauseStartsAt: new Date('2026-10-10'), pauseResumesAt: new Date('2027-01-10') }), now), true);
    assert.equal(isPaid(b()), true);
    // the database filter has the same three pause branches
    const f = JSON.stringify(liveFilter(now));
    assert.ok(f.includes('pauseStartsAt') && f.includes('pauseResumesAt') && f.includes('comped'));
});

test('addMonths keeps the day and clamps short months', () => {
    assert.equal(addMonths(new Date('2027-01-15T00:00:00Z'), 2).toISOString(), '2027-03-15T00:00:00.000Z');
    assert.equal(addMonths(new Date('2027-01-31T00:00:00Z'), 1).toISOString(), '2027-02-28T00:00:00.000Z');
    assert.equal(addMonths(new Date('2027-11-30T00:00:00Z'), 3).toISOString(), '2028-02-29T00:00:00.000Z');
});

test('pause: starts when the paid month ends, nothing refunded, resumes on the right date', withDb(detailer(), async writes => {
    const calls = mkStripe(baseSub());
    const r = await request(app).post('/api/billing/pause').set(auth).send({ months: 2 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(new Date(r.body.data.pauseStartsAt).toISOString(), '2027-01-15T00:00:00.000Z');   // end of the paid month
    assert.equal(new Date(r.body.data.pauseResumesAt).toISOString(), '2027-03-15T00:00:00.000Z');  // two months later
    const [, args] = calls.update[0];
    assert.equal(args.pause_collection.behavior, 'void');                                         // invoices voided, nobody charged
    assert.equal(args.pause_collection.resumes_at, PERIOD_END + 59 * 86400 - 86400);              // one day before the March invoice
    assert.equal(args.proration_behavior, undefined);                                             // no credits or refunds
    assert.equal(writes[0].$set['billing.pauseStartsAt'].toISOString(), '2027-01-15T00:00:00.000Z');
}));

test('pause: months must be 1 to 3', withDb(detailer(), async () => {
    mkStripe(baseSub());
    for (const months of [0, 4, 1.5, '2; drop', undefined, -1]) {
        assert.equal((await request(app).post('/api/billing/pause').set(auth).send({ months })).status, 400, String(months));
    }
}));

test('pause: not allowed without a paid subscription, while cancelling, or when already paused', async () => {
    const run = async (d, sub) => { let status; await withDb(d, async () => { mkStripe(sub); status = (await request(app).post('/api/billing/pause').set(auth).send({ months: 1 })).status; })(); return status; };
    assert.equal(await run(detailer({ subscriptionId: undefined, subscriptionStatus: 'none' }), baseSub()), 409);
    assert.equal(await run(detailer({ comped: true, subscriptionId: undefined }), baseSub()), 409);
    assert.equal(await run(detailer(), baseSub({ status: 'past_due' })), 409);
    assert.equal(await run(detailer(), baseSub({ cancel_at_period_end: true })), 409);
    assert.equal(await run(detailer(), baseSub({ pause_collection: { behavior: 'void' } })), 409);
});

test('resume: undoing a scheduled pause just removes it; ending a pause early charges a fresh month', async () => {
    const future = detailer({ pauseStartsAt: new Date(Date.now() + 5 * 86400000), pauseResumesAt: new Date(Date.now() + 70 * 86400000) });
    await withDb(future, async writes => {
        const calls = mkStripe(baseSub({ pause_collection: { behavior: 'void', resumes_at: 1 } }));
        const r = await request(app).post('/api/billing/resume').set(auth);
        assert.equal(r.status, 200); assert.equal(r.body.resumedNow, false);
        assert.deepEqual(calls.update[0][1], { pause_collection: '' });
        assert.ok(writes[0].$unset['billing.pauseStartsAt']);
    })();
    const current = detailer({ pauseStartsAt: new Date(Date.now() - 5 * 86400000), pauseResumesAt: new Date(Date.now() + 40 * 86400000) });
    await withDb(current, async () => {
        const calls = mkStripe(baseSub({ pause_collection: { behavior: 'void', resumes_at: 1 } }));
        const r = await request(app).post('/api/billing/resume').set(auth);
        assert.equal(r.body.resumedNow, true);
        assert.equal(calls.update[0][1].billing_cycle_anchor, 'now');
        assert.equal(calls.update[0][1].proration_behavior, 'none');                              // full month charged, no discount
    })();
    await withDb(detailer(), async () => { mkStripe(baseSub()); assert.equal((await request(app).post('/api/billing/resume').set(auth)).status, 409); })();
});

test('cancel: ends at the end of the paid month; right away only when already paused', async () => {
    await withDb(detailer(), async writes => {
        const calls = mkStripe(baseSub());
        const r = await request(app).post('/api/billing/cancel').set(auth);
        assert.equal(r.status, 200);
        assert.equal(calls.update[0][1].cancel_at_period_end, true);
        assert.equal(calls.cancel.length, 0);
        assert.equal(writes[0].$set['billing.cancelAtPeriodEnd'], true);
    })();
    const paused = detailer({ pauseStartsAt: new Date(Date.now() - 86400000), pauseResumesAt: new Date(Date.now() + 40 * 86400000) });
    await withDb(paused, async () => {
        const calls = mkStripe(baseSub({ pause_collection: { behavior: 'void', resumes_at: 1 } }));
        const r = await request(app).post('/api/billing/cancel').set(auth);
        assert.equal(r.body.endedNow, true); assert.deepEqual(calls.cancel, ['sub_1']);
    })();
    await withDb(detailer(), async () => { mkStripe(baseSub({ status: 'canceled' })); assert.equal((await request(app).post('/api/billing/cancel').set(auth)).status, 409); })();
});

test('cancel: scheduled pause is dropped when cancelling; undo-cancel works only when set to cancel', async () => {
    await withDb(detailer({ pauseStartsAt: new Date(Date.now() + 86400000), pauseResumesAt: new Date(Date.now() + 80 * 86400000) }), async () => {
        const calls = mkStripe(baseSub({ pause_collection: { behavior: 'void', resumes_at: 1 } }));
        await request(app).post('/api/billing/cancel').set(auth);
        assert.equal(calls.update[0][1].pause_collection, '');
    })();
    await withDb(detailer({ cancelAtPeriodEnd: true }), async () => {
        const calls = mkStripe(baseSub({ cancel_at_period_end: true }));
        assert.equal((await request(app).post('/api/billing/undo-cancel').set(auth)).status, 200);
        assert.equal(calls.update[0][1].cancel_at_period_end, false);
    })();
    await withDb(detailer(), async () => { mkStripe(baseSub()); assert.equal((await request(app).post('/api/billing/undo-cancel').set(auth)).status, 409); })();
});

test('status: reports pause state and the maximum pause length', async () => {
    const od = Detailer.findOne, os = Site.findOne;
    Site.findOne = () => chain(null);
    Detailer.findOne = async () => detailer({ pauseStartsAt: new Date(Date.now() - 86400000), pauseResumesAt: new Date(Date.now() + 30 * 86400000) });
    let r = await request(app).get('/api/billing/status').set(auth);
    assert.equal(r.body.data.listingActive, true);
    assert.equal(r.body.data.listingLive, false);
    assert.equal(r.body.data.paused, true);
    assert.equal(r.body.data.maxPauseMonths, 3);
    Detailer.findOne = async () => detailer({ pauseStartsAt: new Date(Date.now() + 5 * 86400000), pauseResumesAt: new Date(Date.now() + 70 * 86400000) });
    r = await request(app).get('/api/billing/status').set(auth);
    assert.equal(r.body.data.listingLive, true);
    assert.equal(r.body.data.pauseScheduled, true);
    Detailer.findOne = od; Site.findOne = os;
});

test('portal: card and receipts only (cancel and plan changes switched off)', async () => {
    let cfg, sess;
    billing._setStripe({ billingPortal: { configurations: { create: async a => { cfg = a; return { id: 'bpc_1' }; } }, sessions: { create: async a => { sess = a; return { url: 'https://portal' }; } } } });
    await withDb(detailer(), async () => {
        const r = await request(app).post('/api/billing/portal').set(auth);
        assert.equal(r.status, 200);
        assert.equal(cfg.features.subscription_cancel.enabled, false);
        assert.equal(cfg.features.payment_method_update.enabled, true);
        assert.equal(sess.configuration, 'bpc_1');
    })();
});

test('webhook: a stripe pause keeps our dates in step; late events do not erase a live pause', async () => {
    const dId = String(id()); const updates = [];
    const od = Detailer.updateOne; Detailer.updateOne = async (f, u) => { updates.push([f, u]); };
    const events = [
        { type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'c', status: 'active', current_period_end: PERIOD_END, pause_collection: { behavior: 'void', resumes_at: PERIOD_END + 58 * 86400 }, metadata: { detailerId: dId } } } },
        { type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'c', status: 'active', current_period_end: PERIOD_END, pause_collection: null, metadata: { detailerId: dId } } } }
    ];
    let i = 0; billing._setStripe({ webhooks: { constructEvent: () => events[i++] } });
    for (let n = 0; n < 2; n++) assert.equal((await request(app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('stripe-signature', 's').send('{}')).status, 200);
    Detailer.updateOne = od;
    const sets = updates.filter(([, u]) => u.$set && u.$set['billing.pauseResumesAt']);
    assert.equal(sets.length, 1);
    assert.equal(sets[0][1].$set['billing.pauseResumesAt'].toISOString(), new Date((PERIOD_END + 59 * 86400) * 1000).toISOString());
    assert.equal(updates.some(([f, u]) => f['billing.pauseStartsAt'] === null && u.$set['billing.pauseStartsAt']), true);
    const clear = updates.find(([, u]) => u.$unset);
    assert.ok(clear[0]['billing.pauseResumesAt'].$lte instanceof Date);   // only clears a pause that already ended
});

test('customers cannot use subscription controls', async () => {
    User.findById = async () => ({ _id: id(), role: 'customer', isActive: true });
    for (const p of ['pause', 'resume', 'cancel', 'undo-cancel']) assert.equal((await request(app).post('/api/billing/' + p).set(auth)).status, 403, p);
    User.findById = async () => user;
});
