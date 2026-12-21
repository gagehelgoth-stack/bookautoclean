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
const { User, Detailer, Site, Media } = require('../models');
const { signToken } = require('../middleware/auth');
const { renderSite, paymentLink } = require('../services/siteRenderer');
const { sanitizeSite } = require('../services/siteValidation');
const billing = require('../routes/billing');

const id = () => new mongoose.Types.ObjectId();
const chain = result => { const c = { select: () => c, sort: () => c, limit: () => c, populate: () => c, then: (a, b) => Promise.resolve(result).then(a, b) }; return c; };
const detUser = { _id: id(), name: 'Dan', email: 'dan@x.com', role: 'detailer', isActive: true };
const custUser = { _id: id(), name: 'Cat', email: 'cat@x.com', role: 'customer', isActive: true };
User.findById = async uid => [detUser, custUser].find(u => String(u._id) === String(uid)) || null;
const auth = u => ({ Authorization: `Bearer ${signToken(u)}` });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);

const detailerDoc = (extra = {}) => ({
    _id: id(), userId: detUser._id, businessName: 'Dan <b>Detail</b>', bio: 'Great work', status: 'approved',
    location: { city: 'Hays', state: 'KS', zipCode: '67601' }, serviceArea: ['67601', '67602'],
    services: [{ name: 'Full Detail', price: 150, duration: 180, description: 'Everything' }], rating: { average: 4.8, count: 3 },
    billing: { comped: false, subscriptionStatus: 'none' }, save: async function () { return this; }, ...extra
});

// ---------- renderer ----------

test('renderer: escapes every detailer-controlled value', () => {
    const evil = '<script>alert(1)</script>"\'><img src=x onerror=alert(2)>';
    const html = renderSite({
        template: 'pro', headline: evil, tagline: evil, about: evil, ctaLabel: evil,
        testimonials: [{ name: evil, text: evil, rating: 5 }], faqs: [{ q: evil, a: evil }],
        customSections: [{ title: evil, body: evil }], hoursNote: evil,
        payments: [{ type: 'other', handle: evil }, { type: 'cashapp', handle: '$Dan' }],
        socials: { facebook: 'javascript:alert(1)', instagram: 'https://instagram.com/dan' },
        links: [{ label: evil, url: 'javascript:alert(3)' }, { label: 'ok', url: 'https://example.com' }],
        highlights: { certifications: [evil] }, contact: { phone: '620-555-0100', showPhone: true }
    }, { businessName: evil, bio: evil, location: { city: evil, state: 'KS', zipCode: '67601' }, services: [{ name: evil, description: evil, price: 5 }], serviceArea: [] });
    assert.equal(/<script>alert/.test(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '')), false);
    assert.equal(html.includes('<img src=x'), false);
    assert.equal(html.includes('javascript:'), false);
    assert.ok(html.includes('https://cash.app/$Dan'));
    assert.ok(html.includes('https://instagram.com/dan'));
    assert.ok(html.includes("default-src 'none'"));
});

test('renderer: json-ld cannot break out of its script tag', () => {
    const html = renderSite({ template: 'essential' }, { businessName: '</script><script>alert(1)</script>', services: [] });
    const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
    assert.equal(ld.includes('<'), false);
});

test('renderer: all three templates render with logo, colors and sections', () => {
    for (const t of ['essential', 'pro', 'luxury']) {
        const html = renderSite({ template: t, theme: { primary: '#123456', accent: '#abcdef', font: 'classic' }, logo: String(id()), heroImage: String(id()) },
            detailerDoc(), { mediaBase: 'https://api.example.com' });
        assert.ok(html.includes('--primary:#123456'), t);
        assert.ok(html.includes('/api/media/'), t);
        assert.ok(html.includes('Full Detail'), t);
        assert.ok(html.includes('img-src \'self\' data: https://api.example.com'), t);
    }
});

test('renderer: bad colors fall back to the template default; payment links are strict', () => {
    const html = renderSite({ template: 'essential', theme: { primary: 'red;}body{display:none', accent: '' } }, { businessName: 'X', services: [] });
    assert.ok(html.includes('--primary:#0B2D63'));
    assert.equal(paymentLink('cashapp', '$ok_name'), 'https://cash.app/$ok_name');
    assert.equal(paymentLink('cashapp', 'a/../b'), null);
    assert.equal(paymentLink('venmo', 'x y'), null);
    assert.equal(paymentLink('paypal', 'name?x=1'), null);
    assert.equal(paymentLink('zelle', 'a@b.com'), null);
});

// ---------- validation ----------

test('validation: accepts a full, valid site', () => {
    const r = sanitizeSite({
        slug: 'dans-detail', template: 'luxury', theme: { primary: '#000000', accent: '#C9A24B', font: 'bold' },
        headline: 'Hi', payments: [{ type: 'cashapp', handle: '$Dan' }, { type: 'venmo', handle: '@dan-d' }, { type: 'paypal', handle: 'dan' }, { type: 'zelle', handle: 'dan@x.com' }, { type: 'cash' }],
        socials: { instagram: 'https://www.instagram.com/dan', facebook: 'https://facebook.com/dan' },
        hours: [{ day: 'Monday', start: '08:00', end: '17:00' }, { day: 'Sunday', closed: true }],
        testimonials: [{ name: 'A', text: 'Great', rating: 5 }], faqs: [{ q: 'Q?', a: 'A' }], customSections: [{ title: 'T', body: 'B' }],
        contact: { phone: '(620) 555-0100', email: 'dan@x.com', showEmail: true }, highlights: { yearsInBusiness: 5, insured: true, certifications: ['IDA'] }
    });
    assert.equal(r.error, undefined);
    assert.equal(r.value.payments.length, 5);
});

test('validation: rejects bad input', () => {
    const bad = [
        { template: 'neon' }, { slug: 'Bad Slug!' }, { slug: 'admin' }, { theme: { primary: 'blue' } },
        { payments: [{ type: 'cashapp', handle: 'no spaces allowed' }] }, { payments: [{ type: 'bitcoin', handle: 'x' }] },
        { payments: [{ type: 'cash', handle: 'x' }] }, { payments: [{ type: 'venmo', handle: 'abcde' }, { type: 'venmo', handle: 'fghij' }] },
        { socials: { facebook: 'https://evil.com/facebook.com' } }, { socials: { instagram: 'http://instagram.com/x' } },
        { socials: { facebook: 'https://facebook.com@evil.com/x' } }, { links: [{ label: 'x', url: 'javascript:alert(1)' }] },
        { hours: [{ day: 'Monday', start: '17:00', end: '08:00' }] }, { testimonials: [{ text: 'x', rating: 9 }] },
        { headline: 'x'.repeat(91) }, { gallery: new Array(13).fill('a'.repeat(24)) }, { logo: 'not-an-id' },
        { contact: { phone: 'call me' } }, { customSections: new Array(6).fill({ title: 't', body: 'b' }) }
    ];
    for (const b of bad) assert.ok(sanitizeSite(b).error, JSON.stringify(b));
});

test('validation: unknown fields are dropped (cannot set published or billing)', () => {
    const r = sanitizeSite({ headline: 'Hi', published: true, detailer: 'x', termsAcceptedAt: '2020-01-01', billing: { comped: true } });
    assert.deepEqual(Object.keys(r.value), ['headline']);
});

// ---------- routes ----------

test('sites: customers cannot use the builder; unauthenticated cannot', async () => {
    assert.equal((await request(app).get('/api/sites/me')).status, 401);
    assert.equal((await request(app).get('/api/sites/me').set(auth(custUser))).status, 403);
    assert.equal((await request(app).post('/api/billing/listing-checkout').set(auth(custUser))).status, 403);
    assert.equal((await request(app).post('/api/media').set(auth(custUser)).set('Content-Type', 'image/png').send(PNG)).status, 403);
});

test('sites: saving rejects images the detailer does not own', async () => {
    const d = detailerDoc();
    const od = Detailer.findOne, os = Site.findOne, om = Media.find;
    Detailer.findOne = () => chain(d); Site.findOne = async () => null; Site.exists = async () => null;
    Media.find = () => chain([]);
    const r = await request(app).put('/api/sites/me').set(auth(detUser)).send({ logo: String(id()) });
    Detailer.findOne = od; Site.findOne = os; Media.find = om;
    assert.equal(r.status, 400);
});

test('sites: save creates site with auto slug and ignores published flag', async () => {
    const d = detailerDoc();
    const od = Detailer.findOne, os = Site.findOne, oe = Site.exists, osv = Site.prototype.save;
    Detailer.findOne = () => chain(d); Site.findOne = async () => null; Site.exists = async () => null;
    let saved; Site.prototype.save = async function () { await this.validate(); saved = this; return this; };
    const r = await request(app).put('/api/sites/me').set(auth(detUser)).send({ template: 'pro', headline: 'Welcome', published: true });
    Detailer.findOne = od; Site.findOne = os; Site.exists = oe; Site.prototype.save = osv;
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(saved.published, false);
    assert.equal(saved.template, 'pro');
    assert.match(saved.slug, /^dan-b-detail-b$|^[a-z0-9-]+$/);
});

test('sites: cannot publish until the website fee is paid; terms required', async () => {
    const unpaid = detailerDoc(); const site = { slug: 'dan', template: 'essential', published: false, save: async () => {} };
    const od = Detailer.findOne, os = Site.findOne;
    Detailer.findOne = async () => unpaid; Site.findOne = async () => site;
    let r = await request(app).post('/api/sites/me/publish').set(auth(detUser)).send({ published: true, acceptTerms: true });
    assert.equal(r.status, 402);
    const paid = detailerDoc({ billing: { builderPaidCents: 2000 } });
    Detailer.findOne = async () => paid;
    r = await request(app).post('/api/sites/me/publish').set(auth(detUser)).send({ published: true });
    assert.equal(r.status, 400);
    r = await request(app).post('/api/sites/me/publish').set(auth(detUser)).send({ published: true, acceptTerms: true });
    Detailer.findOne = od; Site.findOne = os;
    assert.equal(r.status, 200);
    assert.equal(paid.siteSlug, 'dan');
});

test('public site: only shows when published, approved and paid', async () => {
    const site = { slug: 'dan', published: true, template: 'luxury', detailer: id(), toObject() { return { template: 'luxury' }; } };
    const os = Site.findOne, od = Detailer.findOne;
    let filter;
    Site.findOne = async f => (f.published ? site : null);
    Detailer.findOne = f => { filter = f; return chain(null); };
    let r = await request(app).get('/s/dan');
    assert.equal(r.status, 404);
    assert.equal(filter.status, 'approved');
    assert.ok(JSON.stringify(filter.$and).includes('subscriptionStatus'));
    Detailer.findOne = () => chain(detailerDoc());
    r = await request(app).get('/s/dan');
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('Full Detail'));
    assert.match(r.headers['content-type'], /text\/html/);
    Site.findOne = os; Detailer.findOne = od;
    assert.equal((await request(app).get('/s/..%2fetc')).status, 404);
});

test('media: validates real file signature and size', async () => {
    const oc = Media.countDocuments, ocr = Media.create;
    Media.countDocuments = async () => 0; Media.create = async d => ({ _id: id(), ...d });
    let r = await request(app).post('/api/media').set(auth(detUser)).set('Content-Type', 'image/png').send(PNG);
    assert.equal(r.status, 201);
    r = await request(app).post('/api/media').set(auth(detUser)).set('Content-Type', 'image/png').send(Buffer.from('<svg onload=alert(1)>'));
    assert.equal(r.status, 400);
    r = await request(app).post('/api/media').set(auth(detUser)).set('Content-Type', 'image/svg+xml').send('<svg/>');
    assert.equal(r.status, 400);
    r = await request(app).post('/api/media').set(auth(detUser)).set('Content-Type', 'image/png').send(Buffer.concat([PNG, Buffer.alloc(2.1 * 1024 * 1024)]));
    assert.equal(r.status, 413);
    Media.countDocuments = async () => 30;
    r = await request(app).post('/api/media').set(auth(detUser)).set('Content-Type', 'image/png').send(PNG);
    Media.countDocuments = oc; Media.create = ocr;
    assert.equal(r.status, 400);
});

test('media: served with nosniff and the right type', async () => {
    const of = Media.findById;
    Media.findById = async () => ({ contentType: 'image/png', data: PNG });
    const r = await request(app).get(`/api/media/${id()}`);
    Media.findById = of;
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'], 'image/png');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
});

// ---------- billing ----------

test('billing: listing checkout is a $3/month subscription with the right metadata', async () => {
    const d = detailerDoc(); let args;
    billing._setStripe({ checkout: { sessions: { create: async a => { args = a; return { url: 'https://checkout.stripe.com/x' }; } } } });
    const od = Detailer.findOne; Detailer.findOne = async () => d;
    const r = await request(app).post('/api/billing/listing-checkout').set(auth(detUser));
    Detailer.findOne = od;
    assert.equal(r.status, 200);
    assert.equal(r.body.url, 'https://checkout.stripe.com/x');
    assert.equal(args.mode, 'subscription');
    assert.equal(args.line_items[0].price_data.unit_amount, 300);
    assert.equal(args.line_items[0].price_data.recurring.interval, 'month');
    assert.equal(args.customer_email, 'dan@x.com');
    assert.equal(args.metadata.detailerId, String(d._id));
    assert.ok(args.success_url.startsWith('https://bookautoclean.com/'));
});

test('billing: builder price depends on template ($20 / $27 / $30) and receipt email is set', async () => {
    const od = Detailer.findOne, os = Site.findOne;
    for (const [template, cents] of [['essential', 2000], ['pro', 2700], ['luxury', 3000]]) {
        let args;
        billing._setStripe({ checkout: { sessions: { create: async a => { args = a; return { url: 'https://checkout.stripe.com/y' }; } } } });
        Detailer.findOne = async () => detailerDoc(); Site.findOne = () => chain({ template });
        const r = await request(app).post('/api/billing/builder-checkout').set(auth(detUser));
        assert.equal(r.status, 200, template);
        assert.equal(args.mode, 'payment');
        assert.equal(args.line_items[0].price_data.unit_amount, cents, template);
        assert.equal(args.metadata.totalCents, String(cents));
        assert.equal(args.payment_intent_data.receipt_email, 'dan@x.com');
        assert.equal(args.invoice_creation.enabled, true);
    }
    Detailer.findOne = od; Site.findOne = os;
});

test('billing: upgrading charges only the difference; already covered is blocked; price cannot come from the request', async () => {
    const od = Detailer.findOne, os = Site.findOne; let args;
    billing._setStripe({ checkout: { sessions: { create: async a => { args = a; return { url: 'u' }; } } } });
    Site.findOne = () => chain({ template: 'luxury' });
    Detailer.findOne = async () => detailerDoc({ billing: { builderPaidCents: 2000 } });
    let r = await request(app).post('/api/billing/builder-checkout').set(auth(detUser)).send({ amount: 1, template: 'essential', unit_amount: 1 });
    assert.equal(r.status, 200);
    assert.equal(args.line_items[0].price_data.unit_amount, 1000);   // $30 - $20 already paid
    assert.equal(args.metadata.totalCents, '3000');
    Detailer.findOne = async () => detailerDoc({ billing: { builderPaidCents: 3000 } });
    r = await request(app).post('/api/billing/builder-checkout').set(auth(detUser));
    assert.equal(r.status, 409);
    Site.findOne = () => chain({ template: 'pro' });                  // downgrade after paying luxury: still covered
    assert.equal((await request(app).post('/api/billing/builder-checkout').set(auth(detUser))).status, 409);
    Detailer.findOne = od; Site.findOne = os;
});

test('publish: paying for essential does not unlock pro or luxury', async () => {
    const od = Detailer.findOne, os = Site.findOne;
    const d = detailerDoc({ billing: { builderPaidCents: 2000 } });
    Detailer.findOne = async () => d;
    const mk = template => ({ slug: 'dan', template, published: false, save: async () => {} });
    Site.findOne = async () => mk('pro');
    assert.equal((await request(app).post('/api/sites/me/publish').set(auth(detUser)).send({ published: true, acceptTerms: true })).status, 402);
    Site.findOne = async () => mk('luxury');
    assert.equal((await request(app).post('/api/sites/me/publish').set(auth(detUser)).send({ published: true, acceptTerms: true })).status, 402);
    Site.findOne = async () => mk('essential');
    assert.equal((await request(app).post('/api/sites/me/publish').set(auth(detUser)).send({ published: true, acceptTerms: true })).status, 200);
    Detailer.findOne = od; Site.findOne = os;
});

test('billing: price cannot be changed from the request', async () => {
    const d = detailerDoc(); let args;
    billing._setStripe({ checkout: { sessions: { create: async a => { args = a; return { url: 'u' }; } } } });
    const od = Detailer.findOne; Detailer.findOne = async () => d;
    await request(app).post('/api/billing/listing-checkout').set(auth(detUser)).send({ amount: 1, unit_amount: 1, price: 1 });
    Detailer.findOne = od;
    assert.equal(args.line_items[0].price_data.unit_amount, 300);
});

test('billing webhook: rejects bad signatures, applies paid events', async () => {
    let r = await request(app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('stripe-signature', 'bad').send('{}');
    assert.equal(r.status, 400);

    const updates = [];
    const od = Detailer.updateOne; Detailer.updateOne = async (f, u) => { updates.push([f, u]); };
    const dId = String(id());
    const events = [
        { type: 'checkout.session.completed', data: { object: { payment_status: 'paid', customer: 'cus_1', subscription: 'sub_1', metadata: { kind: 'listing', detailerId: dId } } } },
        { type: 'checkout.session.completed', data: { object: { payment_status: 'paid', customer: 'cus_1', metadata: { kind: 'builder', detailerId: dId, totalCents: '2700' } } } },
        { type: 'checkout.session.completed', data: { object: { payment_status: 'unpaid', customer: 'cus_1', metadata: { kind: 'builder', detailerId: dId } } } },
        { type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'past_due', cancel_at_period_end: false, current_period_end: 1800000000, metadata: { detailerId: dId } } } },
        { type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled', metadata: { detailerId: dId } } } }
    ];
    let i = 0;
    billing._setStripe({ webhooks: { constructEvent: () => events[i++] } });
    for (let n = 0; n < events.length; n++) {
        r = await request(app).post('/api/billing/webhook').set('Content-Type', 'application/json').set('stripe-signature', 'sig').send('{"x":1}');
        assert.equal(r.status, 200);
    }
    Detailer.updateOne = od;
    const main = updates.filter(([, u]) => u.$set && (u.$set['billing.subscriptionStatus'] || u.$set['billing.builderPaidAt']));
    assert.equal(main.length, 4); // unpaid session ignored
    assert.equal(main[0][1].$set['billing.subscriptionStatus'], 'active');
    assert.ok(main[1][1].$set['billing.builderPaidAt'] instanceof Date);
    assert.equal(main[1][1].$set['billing.builderPaidCents'], 2700);
    assert.equal(main[2][1].$set['billing.subscriptionStatus'], 'past_due');
    assert.equal(main[3][1].$set['billing.subscriptionStatus'], 'canceled');
});

test('billing: status never exposes stripe ids', async () => {
    const od = Detailer.findOne, os = Site.findOne;
    Detailer.findOne = async () => detailerDoc({ billing: { stripeCustomerId: 'cus_secret', subscriptionId: 'sub_secret', subscriptionStatus: 'active', builderPaidCents: 2000 } });
    Site.findOne = () => chain({ template: 'luxury' });
    const r = await request(app).get('/api/billing/status').set(auth(detUser));
    Detailer.findOne = od; Site.findOne = os;
    assert.equal(r.body.data.builderPaid, false);
    assert.equal(r.body.data.builderDueCents, 1000);
    assert.deepEqual(r.body.data.builderPrices, { essential: 2000, pro: 2700, luxury: 3000 });
    assert.equal(r.body.data.listingActive, true);
    assert.equal(JSON.stringify(r.body).includes('secret'), false);
});

test('admin: only admins can comp a listing', async () => {
    assert.equal((await request(app).patch(`/api/admin/detailers/${id()}/comp`).set(auth(detUser)).send({ comped: true })).status, 403);
});
