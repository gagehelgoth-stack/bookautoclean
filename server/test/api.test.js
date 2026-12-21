// API tests that run without a database: model calls are stubbed, so these check
// validation, sign-in, permissions and what data is exposed, not MongoDB queries.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const app = require('../server');
const { User, Detailer, Booking, Contact } = require('../models');
Contact.updateOne = async () => ({});
const { signToken } = require('../middleware/auth');

const id = () => new mongoose.Types.ObjectId();
const chain = result => {
    const c = { select: () => c, sort: () => c, limit: () => c, populate: () => c, then: (res, rej) => Promise.resolve(result).then(res, rej) };
    return c;
};

// Pretend these accounts exist in the database
const customer = { _id: id(), name: 'Cathy', email: 'c@x.com', role: 'customer', isActive: true };
const detailerUser = { _id: id(), name: 'Dan', email: 'd@x.com', role: 'detailer', isActive: true };
const users = { [customer._id]: customer, [detailerUser._id]: detailerUser };
User.findById = async uid => users[uid] || null;

const auth = u => ({ Authorization: `Bearer ${signToken(u)}` });

test('register: rejects bad input and admin role', async () => {
    let r = await request(app).post('/api/auth/register').send({ name: 'A', email: 'nope', password: 'longenough1' });
    assert.equal(r.status, 400);
    r = await request(app).post('/api/auth/register').send({ name: 'A', email: 'a@b.com', password: 'short' });
    assert.equal(r.status, 400);
    r = await request(app).post('/api/auth/register').send({ name: 'A', email: 'a@b.com', password: 'longenough1', role: 'admin' });
    assert.equal(r.status, 400);
});

test('register: creates customer, returns token, never returns the password', async () => {
    const orig = User.prototype.save;
    User.prototype.save = async function () { await this.validate(); return this; };
    const r = await request(app).post('/api/auth/register').send({ name: 'New Person', email: 'New@Example.com', password: 'longenough1', marketingOptIn: true });
    User.prototype.save = orig;
    assert.equal(r.status, 201);
    assert.ok(r.body.token);
    assert.equal(r.body.user.role, 'customer');
    assert.equal(r.body.user.marketingOptIn, true);
    assert.equal(r.body.user.email, 'new@example.com');
    assert.equal(JSON.stringify(r.body).includes('password'), false);
});

test('register: duplicate email gives 409', async () => {
    const orig = User.prototype.save;
    User.prototype.save = async function () { const e = new Error('dup'); e.code = 11000; throw e; };
    const r = await request(app).post('/api/auth/register').send({ name: 'A', email: 'dup@b.com', password: 'longenough1' });
    User.prototype.save = orig;
    assert.equal(r.status, 409);
});

test('login: wrong password and unknown email give the same answer', async () => {
    const hash = await bcrypt.hash('rightpassword1', 4);
    const stored = { _id: customer._id, email: 'c@x.com', role: 'customer', isActive: true, password: hash, name: 'Cathy' };
    User.findOne = ({ email }) => chain(email === 'c@x.com' ? stored : null);

    const bad = await request(app).post('/api/auth/login').send({ email: 'c@x.com', password: 'wrongpassword1' });
    const none = await request(app).post('/api/auth/login').send({ email: 'ghost@x.com', password: 'wrongpassword1' });
    assert.equal(bad.status, 401);
    assert.equal(none.status, 401);
    assert.equal(bad.body.error, none.body.error);

    const ok = await request(app).post('/api/auth/login').send({ email: 'c@x.com', password: 'rightpassword1' });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.token);
    assert.equal(ok.body.user.password, undefined);
});

test('protected routes need a valid token', async () => {
    assert.equal((await request(app).get('/api/bookings')).status, 401);
    assert.equal((await request(app).get('/api/bookings').set('Authorization', 'Bearer garbage')).status, 401);
    assert.equal((await request(app).get('/api/auth/me').set(auth(customer))).status, 200);
});

test('roles are enforced', async () => {
    // customers cannot use admin routes or create detailer listings
    assert.equal((await request(app).get('/api/admin/detailers').set(auth(customer))).status, 403);
    assert.equal((await request(app).patch(`/api/admin/detailers/${id()}/status`).set(auth(detailerUser)).send({ status: 'approved' })).status, 403);
    assert.equal((await request(app).post('/api/detailers').set(auth(customer)).send({})).status, 403);
    // detailers cannot create bookings
    assert.equal((await request(app).post('/api/bookings').set(auth(detailerUser)).send({})).status, 403);
});

test('search: validates zip, only approved listings, hides private fields', async () => {
    assert.equal((await request(app).get('/api/detailers?zipCode=abcde')).status, 400);
    assert.equal((await request(app).get('/api/detailers?zipCode=00000')).status, 400);

    let seenFilter, seenSelect;
    const orig = Detailer.find;
    Detailer.find = f => { seenFilter = f; const c = chain([]); c.select = s => { seenSelect = s; return c; }; return c; };
    const r = await request(app).get('/api/detailers?zipCode=67601&radius=25');
    Detailer.find = orig;
    assert.equal(r.status, 200);
    assert.equal(r.body.searchedZip.city, 'Hays');
    assert.equal(seenFilter.status, 'approved');
    assert.ok(seenFilter.$or[0]['location.zipCode'].$in.includes('67601'));
    // unpaid listings never show up
    assert.ok(JSON.stringify(seenFilter.$and).includes('subscriptionStatus'));
    for (const f of ['userId', 'billing']) assert.ok(seenSelect.includes(`-${f}`), `${f} must be hidden`);
});

test('search: operator injection in query is ignored', async () => {
    let seenFilter;
    const orig = Detailer.find;
    Detailer.find = f => { seenFilter = f; return chain([]); };
    await request(app).get('/api/detailers?minRating[$gt]=0&featured[$ne]=1');
    Detailer.find = orig;
    assert.equal(seenFilter['rating.average'], undefined);
    assert.equal(seenFilter.isFeatured, undefined);
});

test('listing: validates input and ignores fields a detailer must not set', async () => {
    const base = { businessName: 'Dan Detail', zipCode: '67601' };
    let r = await request(app).post('/api/detailers').set(auth(detailerUser)).send({ ...base, website: 'javascript:alert(1)' });
    assert.equal(r.status, 400);
    r = await request(app).post('/api/detailers').set(auth(detailerUser)).send({ ...base, zipCode: '99999x' });
    assert.equal(r.status, 400);
    r = await request(app).post('/api/detailers').set(auth(detailerUser)).send({ ...base, services: [{ name: 'Wash', price: -5 }] });
    assert.equal(r.status, 400);

    let created;
    const o1 = Detailer.exists, o2 = Detailer.create;
    Detailer.exists = async () => null;
    Detailer.create = async doc => { created = doc; return doc; };
    r = await request(app).post('/api/detailers').set(auth(detailerUser)).send({
        ...base, website: 'https://dandetail.com',
        services: [{ name: 'Full Detail', price: 150, duration: 180 }],
        status: 'approved', isFeatured: true, billing: { comped: true }, rating: { average: 5, count: 999 }, isVerified: true, userId: String(id())
    });
    Detailer.exists = o1; Detailer.create = o2;

    assert.equal(r.status, 201);
    assert.equal(created.status, 'pending');
    assert.equal(String(created.userId), String(detailerUser._id));
    for (const f of ['isFeatured', 'billing', 'rating', 'isVerified']) assert.equal(created[f], undefined, `${f} must not be settable`);
    assert.equal(created.location.city, 'Hays');
    assert.equal(created.location.state, 'KS');
});

test('reviews: need a completed booking', async () => {
    const dId = id();
    const od = Detailer.findOne, ob = Booking.exists;
    Detailer.findOne = async () => ({ _id: dId, reviews: [], updateRating() {}, save: async () => {} });
    Booking.exists = async () => null;
    const r = await request(app).post(`/api/detailers/${dId}/reviews`).set(auth(customer)).send({ rating: 5 });
    Detailer.findOne = od; Booking.exists = ob;
    assert.equal(r.status, 403);
});

test('bookings: a customer cannot read someone else\'s booking', async () => {
    const ob = Booking.findById;
    Booking.findById = async () => ({ customer: id(), detailer: id() });
    const r = await request(app).get(`/api/bookings/${id()}`).set(auth(customer));
    Booking.findById = ob;
    assert.equal(r.status, 404);
});

test('bookings: customers only see their own', async () => {
    let seen;
    const ob = Booking.find;
    Booking.find = f => { seen = f; return chain([]); };
    await request(app).get('/api/bookings?customer=someoneelse').set(auth(customer));
    Booking.find = ob;
    assert.equal(String(seen.customer), String(customer._id));
});

test('booking price comes from the listing, not the request', async () => {
    const dId = id();
    const od = Detailer.findOne;
    Detailer.findOne = async () => ({ _id: dId, services: [{ name: 'Wash', price: 50, duration: 60 }] });
    const oa = require('../models').Availability.findOne;
    require('../models').Availability.findOne = async () => ({ isSlotAvailable: () => true, bookSlot() {}, save: async () => {} });
    let saved;
    const os = Booking.prototype.save;
    Booking.prototype.save = async function () { await this.validate(); saved = this; return this; };
    const odu = Detailer.findByIdAndUpdate;
    Detailer.findByIdAndUpdate = async () => ({});
    const r = await request(app).post('/api/bookings').set(auth(customer)).send({
        detailer: String(dId), service: { name: 'Wash', price: 1 }, appointmentDate: '2027-01-15',
        timeSlot: { start: '09:00', end: '10:00' }, paymentMethod: 'cash'
    });
    Detailer.findOne = od; require('../models').Availability.findOne = oa; Booking.prototype.save = os; Detailer.findByIdAndUpdate = odu;
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(saved.service.price, 50);
    assert.equal(saved.payment.amount, 50);
    assert.equal(saved.payment.platformFee, undefined); // no commission: customers pay detailers directly
});
