process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.PUBLIC_API_URL = 'https://api.example.com';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../server');
const { User, Detailer, Contact, Campaign, CampaignRecipient, Site } = require('../models');
const { signToken } = require('../middleware/auth');
const mailer = require('../services/mailer');
const sender = require('../services/campaignSender');
const { sign } = require('../services/signing');

const id = () => new mongoose.Types.ObjectId();
const chain = r => { let rows = r; const c = { select: () => c, sort: () => c, limit: n => { rows = Array.isArray(rows) ? rows.slice(0, n) : rows; return c; }, then: (a, b) => Promise.resolve(rows).then(a, b) }; return c; };

// ----- a tiny in-memory database for the three collections the sender touches -----
let recipients, camp, unsubscribed, detailer;
function fakeDb(n) {
    detailer = { _id: id(), userId: id(), businessName: 'Dan Detail', status: 'approved', billing: { subscriptionStatus: 'active' }, emailSettings: { mailingAddress: '1 Main St, Hays KS' } };
    camp = { _id: id(), detailer: detailer._id, status: 'sending', subject: 'Hi {{firstName}}', body: 'Hello', buttonLabel: 'Book', buttonUrl: 'https://dan.com', extraLinks: [], leaseUntil: null };
    unsubscribed = new Set();
    recipients = Array.from({ length: n }, (_, i) => ({ _id: new mongoose.Types.ObjectId(i + 1), campaign: camp._id, contact: id(), email: `c${i}@x.com`, name: `Cust ${i}`, status: 'pending', attempts: 0 }));
    const match = (r, f) => Object.entries(f).every(([k, v]) => {
        if (k === '_id' && v.$in) return v.$in.some(x => String(x) === String(r._id));
        if (k === 'attempts' && v.$gte !== undefined) return r.attempts >= v.$gte;
        return String(r[k]) === String(v);
    });
    CampaignRecipient.find = f => chain(recipients.filter(r => match(r, f)).sort((a, b) => String(a._id).localeCompare(String(b._id))));
    CampaignRecipient.updateMany = async (f, u) => { recipients.filter(r => match(r, f)).forEach(r => { if (u.$set) Object.assign(r, u.$set); if (u.$inc) for (const k in u.$inc) r[k] += u.$inc[k]; }); };
    CampaignRecipient.countDocuments = async f => recipients.filter(r => match(r, f)).length;
    Contact.find = f => chain(f.unsubscribed ? recipients.filter(r => unsubscribed.has(String(r.contact))).map(r => ({ _id: r.contact })) : []);
    Detailer.findById = async () => detailer;
    Site.findOne = () => chain(null);
    Campaign.findOneAndUpdate = async (f, u) => {
        const now = new Date();
        if (f.status !== camp.status) return null;
        if (camp.leaseUntil && camp.leaseUntil >= now) return null;     // someone else holds it
        Object.assign(camp, u.$set); return camp;
    };
    Campaign.updateOne = async (f, u) => { if (u.$set) Object.assign(camp, u.$set); if (u.$unset) for (const k in u.$unset) delete camp[k]; };
    Campaign.find = () => chain(camp.status === 'sending' && (!camp.leaseUntil || camp.leaseUntil < new Date()) ? [camp] : []);
}
const expireLease = () => { camp.leaseUntil = new Date(Date.now() - 1000); };
const sentTo = []; let calls;
function okSender(failOn = []) {
    sentTo.length = 0; calls = [];
    mailer._setSender(async (msgs, opts) => {
        calls.push({ n: msgs.length, key: opts.idempotencyKey });
        if (failOn.includes(calls.length)) throw new Error('network down');
        msgs.forEach(m => sentTo.push(m.to)); return { ok: true };
    });
}
const pending = () => recipients.filter(r => r.status === 'pending').length;
const settle = () => new Promise(r => setImmediate(r));

test('send: everyone gets exactly one email, personalised, with unsubscribe and tracked links', async () => {
    fakeDb(3); okSender(); sender._reset();
    await sender.deliver(camp._id);
    assert.deepEqual(sentTo.sort(), ['c0@x.com', 'c1@x.com', 'c2@x.com']);
    assert.equal(camp.status, 'sent'); assert.equal(camp.sentCount, 3); assert.equal(camp.leaseUntil, undefined);
    assert.ok(recipients.every(r => r.status === 'sent'));
    let msg; mailer._setSender(async m => { msg = m[0]; return { ok: true }; });
    fakeDb(1); await sender.deliver(camp._id);
    const tid = String(recipients[0].contact);
    assert.ok(msg.html.includes(`/t/c/${camp._id}/${tid}/0/${sign('c', String(camp._id), tid, 0)}`));
    assert.ok(msg.headers['List-Unsubscribe'].includes(`/u/${tid}.${sign('u', tid)}`));
    assert.equal(msg.subject, 'Hi Cust');
});

test('restart: a send cut off halfway finishes the rest and never repeats anyone', async () => {
    fakeDb(250); okSender([2]); sender._reset();            // the second batch of 100 fails (as if the server died)
    await sender.deliver(camp._id);
    assert.equal(camp.status, 'sending');                   // not marked done
    assert.equal(sentTo.length, 100);
    assert.equal(pending(), 150);
    assert.ok(camp.leaseUntil > new Date());                // waits a few minutes before retrying

    expireLease();                                          // time passes; the sweep finds it
    assert.equal(await sender.resumeStuck(), 1);
    await settle(); await new Promise(r => setTimeout(r, 30));
    assert.equal(camp.status, 'sent');
    assert.equal(sentTo.length, 250);                       // 100 + 150, no repeats
    assert.equal(new Set(sentTo).size, 250);
    assert.equal(camp.sentCount, 250);
});

test('retry after a failure uses a new idempotency key; a crash retry keeps the same key', async () => {
    fakeDb(5); okSender([1]); sender._reset();
    await sender.deliver(camp._id);                         // fails: attempts becomes 1
    expireLease(); await sender.deliver(camp._id);          // succeeds
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0].key, calls[1].key);            // failed attempt is not replayed from cache
    // crash after the provider accepted the batch but before we recorded it: same recipients, same attempt, same key
    fakeDb(5); const keys = [];
    mailer._setSender(async (m, o) => { keys.push(o.idempotencyKey); return { ok: true }; });
    sender._reset(); const real = CampaignRecipient.updateMany;
    let boom = true; CampaignRecipient.updateMany = async (f, u) => { if (boom && u.$set && u.$set.status === 'sent') { boom = false; throw new Error('crash'); } return real(f, u); };
    await sender.deliver(camp._id);                         // dies while marking sent (error is caught inside)
    CampaignRecipient.updateMany = real; expireLease(); sender._reset();
    await sender.deliver(camp._id);
    assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]);
    assert.equal(camp.status, 'sent');
});

test('gives up on an address after 3 failed attempts and still finishes', async () => {
    fakeDb(2); okSender([1, 2, 3]); sender._reset();
    for (let i = 0; i < 4; i++) { await sender.deliver(camp._id); expireLease(); sender._reset(); }
    assert.ok(recipients.every(r => r.status === 'failed'));
    assert.equal(camp.status, 'failed'); assert.equal(camp.failedCount, 2); assert.equal(camp.sentCount, 0);
});

test('someone who unsubscribes after the send started is skipped', async () => {
    fakeDb(3); okSender(); sender._reset();
    unsubscribed.add(String(recipients[1].contact));
    await sender.deliver(camp._id);
    assert.deepEqual(sentTo.sort(), ['c0@x.com', 'c2@x.com']);
    assert.equal(recipients[1].status, 'skipped');
    assert.equal(camp.status, 'sent');
});

test('two servers cannot send the same email at once (lease)', async () => {
    fakeDb(3); okSender(); sender._reset();
    camp.leaseUntil = new Date(Date.now() + 60000);         // another server holds it
    await sender.deliver(camp._id);
    assert.equal(sentTo.length, 0);
    expireLease(); await sender.deliver(camp._id);
    assert.equal(sentTo.length, 3);
});

test('shutdown: stop() halts new batches and leaves the work to resume', async () => {
    fakeDb(250); okSender(); sender._reset();
    mailer._setSender(async msgs => { calls.push(msgs.length); sender.stop(); msgs.forEach(m => sentTo.push(m.to)); return { ok: true }; });
    sentTo.length = 0; calls = [];
    await sender.deliver(camp._id);
    assert.equal(sentTo.length, 100); assert.equal(camp.status, 'sending'); assert.equal(pending(), 150);
    sender._reset(); okSender(); expireLease(); await sender.deliver(camp._id);
    assert.equal(sentTo.length, 150); assert.equal(camp.status, 'sent');
});

test('send route: snapshots recipients, answers right away, and a double click cannot send twice', async () => {
    const user = { _id: id(), name: 'Dan', email: 'd@x.com', role: 'detailer', isActive: true };
    User.findById = async () => user;
    const d = { _id: id(), userId: user._id, businessName: 'Dan Detail', status: 'approved', billing: { subscriptionStatus: 'active' }, emailSettings: { mailingAddress: '1 Main St, Hays KS' } };
    Detailer.findOne = async () => d;
    const c = { _id: id(), status: 'draft', buttonUrl: '', extraLinks: [] };
    Campaign.findOne = async () => c;
    const contacts = [{ _id: id(), email: 'a@x.com', name: 'Ann' }, { _id: id(), email: 'b@x.com', name: '' }];
    Contact.find = () => chain(contacts);
    Campaign.aggregate = async () => [];
    let lock = 0; Campaign.findOneAndUpdate = async () => (lock++ === 0 ? { ...c, status: 'sending' } : null);
    let inserted; CampaignRecipient.insertMany = async rows => { inserted = rows; return rows; };
    mailer._setSender(async () => ({ ok: true }));
    const del = sender.deliver; let started = 0; sender.deliver = async () => { started++; };
    const auth = { Authorization: `Bearer ${signToken(user)}` };
    const r = await request(app).post(`/api/campaigns/${c._id}/send`).set(auth);
    assert.equal(r.status, 202);
    assert.equal(inserted.length, 2); assert.equal(inserted[0].email, 'a@x.com');
    assert.equal(started, 1);
    assert.equal((await request(app).post(`/api/campaigns/${c._id}/send`).set(auth)).status, 409);
    assert.equal(started, 1);
    sender.deliver = del;
});
