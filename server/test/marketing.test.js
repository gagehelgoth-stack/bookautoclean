process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.PUBLIC_API_URL = 'https://api.example.com';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../server');
const { User, Detailer, Contact, Campaign, Click, TrackedLink } = require('../models');
const { signToken } = require('../middleware/auth');
const mailer = require('../services/mailer');
const { sign } = require('../services/signing');
const { renderCampaignEmail } = require('../services/emailRenderer');
const { toCsv } = require('../services/csv');
const campaigns = require('../routes/campaigns');

const id = () => new mongoose.Types.ObjectId();
const chain = result => { const c = { select: () => c, sort: () => c, limit: () => c, skip: () => c, populate: () => c, catch: f => Promise.resolve(result).catch(f), then: (a, b) => Promise.resolve(result).then(a, b) }; return c; };
const dUser = { _id: id(), name: 'Dan', email: 'dan@x.com', role: 'detailer', isActive: true };
const cUser = { _id: id(), name: 'Cat', email: 'cat@x.com', role: 'customer', isActive: true };
const aUser = { _id: id(), name: 'Owner', email: 'owner@x.com', role: 'admin', isActive: true };
User.findById = async uid => [dUser, cUser, aUser].find(u => String(u._id) === String(uid)) || null;
const auth = u => ({ Authorization: `Bearer ${signToken(u)}` });
const mkDetailer = (o = {}) => ({ _id: id(), userId: dUser._id, businessName: 'Dan Detail', status: 'approved',
    billing: { subscriptionStatus: 'active' }, emailSettings: { mailingAddress: '1 Main St, Hays, KS 67601', replyTo: '' },
    save: async function () { return this; }, ...o });
const withDet = d => { Detailer.findOne = async () => d; };

test('customer list: only for detailers, always filtered to their own detailer id', async () => {
    assert.equal((await request(app).get('/api/contacts').set(auth(cUser))).status, 403);
    assert.equal((await request(app).get('/api/contacts')).status, 401);
    const d = mkDetailer(); withDet(d);
    let seen;
    Contact.find = f => { seen = f; return chain([]); }; Contact.countDocuments = async () => 0;
    await request(app).get('/api/contacts?detailer=someoneelse').set(auth(dUser));
    assert.equal(String(seen.detailer), String(d._id));
    // cannot touch another detailer's contact
    let upd;
    Contact.findOneAndDelete = async f => { upd = f; return null; };
    const r = await request(app).delete(`/api/contacts/${id()}`).set(auth(dUser));
    assert.equal(r.status, 404);
    assert.equal(String(upd.detailer), String(d._id));
});

test('customer list: add needs confirmation and a valid email; import dedupes and counts', async () => {
    const d = mkDetailer(); withDet(d);
    Contact.countDocuments = async () => 0;
    let r = await request(app).post('/api/contacts').set(auth(dUser)).send({ email: 'a@b.com' });
    assert.equal(r.status, 400);
    r = await request(app).post('/api/contacts').set(auth(dUser)).send({ email: 'nope', confirmed: true });
    assert.equal(r.status, 400);
    let ops;
    Contact.bulkWrite = async o => { ops = o; return { upsertedCount: o.length }; };
    r = await request(app).post('/api/contacts/import').set(auth(dUser)).send({ confirmed: true, contacts: [
        { name: 'A', email: 'A@b.com' }, { name: 'A again', email: 'a@b.com' }, { email: 'bad' }, { name: '<b>x</b>', email: 'c@d.com' }] });
    assert.equal(r.status, 200);
    assert.equal(r.body.added, 2); assert.equal(r.body.invalid, 1);
    assert.equal(ops[0].updateOne.update.$setOnInsert.unsubscribed, undefined); // never resubscribes
    assert.equal(ops.every(o => o.updateOne.update.$set === undefined), true);  // never overwrites existing rows
});

test('csv export blocks spreadsheet formulas', () => {
    const csv = toCsv([{ n: '=HYPERLINK("http://evil")', e: 'a,b@x.com' }], [{ label: 'N', key: 'n' }, { label: 'E', key: 'e' }]);
    assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`));
    assert.ok(csv.includes('"a,b@x.com"'));
});

test('admin sees all customers; detailers cannot', async () => {
    assert.equal((await request(app).get('/api/admin/contacts').set(auth(dUser))).status, 403);
    assert.equal((await request(app).get('/api/admin/customers').set(auth(dUser))).status, 403);
    let seen;
    Contact.find = f => { seen = f; return chain([{ email: 'a@b.com' }]); }; Contact.countDocuments = async () => 1;
    const r = await request(app).get('/api/admin/contacts').set(auth(aUser));
    assert.equal(r.status, 200);
    assert.equal(seen.detailer, undefined); // no detailer filter for the owner
    User.find = () => chain([{ name: 'Cat', email: 'cat@x.com' }]);
    assert.equal((await request(app).get('/api/admin/customers').set(auth(aUser))).body.total, 1);
});

test('email: rendering escapes text, only https links, includes unsubscribe and address', () => {
    const evil = '<script>alert(1)</script>';
    const m = renderCampaignEmail({
        campaign: { subject: `Hi {{firstName}} ${evil}`, body: `Hello {{firstName}}\n\n${evil}`, buttonLabel: evil, buttonUrl: 'https://dan.com/book', extraLinks: [{ label: 'bad', url: 'javascript:alert(1)' }, { label: 'Ig', url: 'https://instagram.com/dan' }] },
        detailer: { businessName: evil, emailSettings: { mailingAddress: '1 Main St' } }, contact: { name: 'Sam Smith' },
        trackUrl: i => `https://api.example.com/t/${i}`, unsubscribeUrl: 'https://api.example.com/u/x'
    });
    assert.equal(m.html.includes('<script>'), false);
    assert.equal(m.html.includes('javascript:'), false);
    assert.ok(m.html.includes('https://api.example.com/t/0'));
    assert.ok(m.html.includes('https://api.example.com/t/2'));      // second extra link keeps its index
    assert.ok(m.html.includes('Unsubscribe') && m.html.includes('1 Main St'));
    assert.ok(m.subject.startsWith('Hi Sam'));
    assert.ok(m.text.includes('Unsubscribe: https://api.example.com/u/x'));
});

test('campaign: validation', async () => {
    withDet(mkDetailer());
    const ok = { name: 'Spring', subject: 'Hi', body: 'Hello', template: 'special-offer' };
    Campaign.create = async d => ({ _id: id(), ...d });
    assert.equal((await request(app).post('/api/campaigns').set(auth(dUser)).send(ok)).status, 201);
    for (const bad of [{ ...ok, subject: '' }, { ...ok, buttonLabel: 'Go', buttonUrl: 'http://x.com' }, { ...ok, buttonLabel: 'Go' }, { ...ok, extraLinks: [{ label: 'a', url: 'ftp://x' }] }, { ...ok, template: 'nope' }, { ...ok, body: 'x'.repeat(3001) }]) {
        assert.equal((await request(app).post('/api/campaigns').set(auth(dUser)).send(bad)).status, 400, JSON.stringify(bad).slice(0, 80));
    }
});

test('campaign send: blocked without paid listing, mailing address, or when already sent', async () => {
    const camp = { _id: id(), status: 'draft', buttonUrl: '', extraLinks: [] };
    Campaign.findOne = async () => camp;
    mailer._setSender(async () => ({ ok: true }));
    withDet(mkDetailer({ billing: { subscriptionStatus: 'none' } }));
    assert.equal((await request(app).post(`/api/campaigns/${camp._id}/send`).set(auth(dUser))).status, 403);
    withDet(mkDetailer({ emailSettings: { mailingAddress: '' } }));
    assert.equal((await request(app).post(`/api/campaigns/${camp._id}/send`).set(auth(dUser))).status, 403);
    withDet(mkDetailer({ status: 'pending' }));
    assert.equal((await request(app).post(`/api/campaigns/${camp._id}/send`).set(auth(dUser))).status, 403);
    Campaign.findOne = async () => ({ ...camp, status: 'sent' });
    withDet(mkDetailer());
    assert.equal((await request(app).post(`/api/campaigns/${camp._id}/send`).set(auth(dUser))).status, 409);
});

test('campaign send: only subscribed contacts of this detailer, signed links, unsubscribe headers, cannot double send', async () => {
    const d = mkDetailer(); withDet(d);
    const camp = { _id: id(), detailer: d._id, status: 'draft', subject: 'Hi {{firstName}}', body: 'Hello', buttonLabel: 'Book', buttonUrl: 'https://dan.com/book', extraLinks: [] };
    camp.toObject = () => camp;
    Campaign.findOne = async () => camp;
    const contacts = [{ _id: id(), email: 'a@x.com', name: 'Ann Lee' }, { _id: id(), email: 'b@x.com', name: '' }];
    let contactFilter;
    Contact.find = f => { contactFilter = f; return chain(contacts); };
    Campaign.aggregate = async () => [];
    let lock = 0;
    Campaign.findOneAndUpdate = async () => (lock++ === 0 ? { ...camp, status: 'sending' } : null);
    const updates = [];
    Campaign.updateOne = async (f, u) => { updates.push(u.$set); };
    Site_stub();
    let sentMsgs; let resolveDone; const done = new Promise(r => { resolveDone = r; });
    mailer._setSender(async msgs => { sentMsgs = msgs; return { ok: true }; });
    const origUpdate = Campaign.updateOne;
    Campaign.updateOne = async (f, u) => { await origUpdate(f, u); if (u.$set.status) resolveDone(); };

    const r = await request(app).post(`/api/campaigns/${camp._id}/send`).set(auth(dUser));
    assert.equal(r.status, 202);
    await done;
    assert.equal(String(contactFilter.detailer), String(d._id));
    assert.equal(contactFilter.unsubscribed, false);
    assert.equal(sentMsgs.length, 2);
    const m = sentMsgs[0], tid = String(contacts[0]._id);
    assert.ok(m.html.includes(`/t/c/${camp._id}/${tid}/0/${sign('c', String(camp._id), tid, 0)}`));
    assert.ok(m.headers['List-Unsubscribe'].includes(`/u/${tid}.${sign('u', tid)}`));
    assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.equal(m.subject, 'Hi Ann');
    assert.equal(sentMsgs[1].subject, 'Hi there');
    assert.equal(updates.at(-1).status, 'sent');
    assert.equal(updates.at(-1).sentCount, 2);
    // second click on Send finds the lock taken
    const r2 = await request(app).post(`/api/campaigns/${camp._id}/send`).set(auth(dUser));
    assert.equal(r2.status, 409);
});
function Site_stub() { require('../models').Site.findOne = () => chain(null); }

test('campaign send: monthly limit and recipient cap enforced', async () => {
    const d = mkDetailer(); withDet(d);
    const camp = { _id: id(), status: 'draft' };
    Campaign.findOne = async () => camp;
    mailer._setSender(async () => ({ ok: true }));
    Contact.find = () => chain(new Array(501).fill({ _id: id(), email: 'a@x.com' }));
    assert.equal((await request(app).post(`/api/campaigns/${camp._id}/send`).set(auth(dUser))).status, 400);
    Contact.find = () => chain([{ _id: id(), email: 'a@x.com' }]);
    Campaign.aggregate = async () => [{ n: 1000 }];
    assert.equal((await request(app).post(`/api/campaigns/${camp._id}/send`).set(auth(dUser))).status, 429);
});

test('tracking: valid signed link redirects and records a click; forged or bot clicks do not', async () => {
    const cid = String(id()), tid = String(id()), det = id();
    Campaign.findById = () => chain({ detailer: det, buttonUrl: 'https://dan.com/book', extraLinks: [{ label: 'x', url: 'https://instagram.com/dan' }] });
    const clicks = []; Click.create = async d => { clicks.push(d); return d; };
    let r = await request(app).get(`/t/c/${cid}/${tid}/0/${sign('c', cid, tid, 0)}`).set('User-Agent', 'Mozilla/5.0 (iPhone)');
    assert.equal(r.status, 302); assert.equal(r.headers.location, 'https://dan.com/book');
    assert.equal(clicks.length, 1); assert.equal(String(clicks[0].detailer), String(det));
    r = await request(app).get(`/t/c/${cid}/${tid}/1/${sign('c', cid, tid, 1)}`).set('User-Agent', 'Mozilla/5.0');
    assert.equal(r.headers.location, 'https://instagram.com/dan');
    r = await request(app).get(`/t/c/${cid}/${tid}/0/${sign('c', cid, tid, 1)}`); // wrong signature for index
    assert.equal(r.status, 404);
    r = await request(app).get(`/t/c/${cid}/${tid}/0/AAAAAAAAAAAAAAAAAAAAAA`);
    assert.equal(r.status, 404);
    const before = clicks.length;
    r = await request(app).get(`/t/c/${cid}/${tid}/0/${sign('c', cid, tid, 0)}`).set('User-Agent', 'Googlebot/2.1');
    assert.equal(r.status, 302); assert.equal(clicks.length, before); // redirect works, but not counted
});

test('tracking: standalone short links redirect and count', async () => {
    const det = id(); const clicks = [];
    TrackedLink.findOne = async ({ code }) => (code === 'abc12345' ? { _id: id(), detailer: det, url: 'https://dan.com' } : null);
    Click.create = async d => { clicks.push(d); return d; };
    let r = await request(app).get('/t/l/abc12345').set('User-Agent', 'Mozilla/5.0');
    assert.equal(r.status, 302); assert.equal(r.headers.location, 'https://dan.com/'); assert.equal(clicks.length, 1);
    assert.equal((await request(app).get('/t/l/nothing12')).status, 404);
    assert.equal((await request(app).get('/t/l/..%2F..')).status, 404);
});

test('links: create validates, stays scoped to the detailer', async () => {
    const d = mkDetailer(); withDet(d);
    TrackedLink.countDocuments = async () => 0;
    let doc; TrackedLink.create = async x => { doc = x; return { _id: id(), ...x }; };
    assert.equal((await request(app).post('/api/links').set(auth(dUser)).send({ name: 'IG', url: 'javascript:alert(1)' })).status, 400);
    const r = await request(app).post('/api/links').set(auth(dUser)).send({ name: 'Instagram bio', url: 'https://dan.com/book' });
    assert.equal(r.status, 201);
    assert.equal(String(doc.detailer), String(d._id));
    assert.match(r.body.data.shortUrl, /^https:\/\/api\.example\.com\/t\/l\/[A-Za-z0-9_-]{8}$/);
});

test('unsubscribe: GET shows a confirm button and changes nothing; POST unsubscribes; forged token rejected', async () => {
    const tid = String(id()); const token = `${tid}.${sign('u', tid)}`;
    Contact.findById = () => chain({ detailer: id(), unsubscribed: false });
    Detailer.findById = () => chain({ businessName: 'Dan Detail' });
    let updated = 0; Contact.updateOne = async () => { updated++; };
    let r = await request(app).get(`/u/${token}`);
    assert.equal(r.status, 200); assert.ok(r.text.includes('Dan Detail')); assert.equal(updated, 0);
    r = await request(app).post(`/u/${token}`).type('form').send('List-Unsubscribe=One-Click');
    assert.equal(r.status, 200); assert.equal(updated, 1);
    assert.equal((await request(app).post(`/u/${tid}.AAAAAAAAAAAAAAAAAAAAAA`)).status, 404);
    assert.equal(updated, 1);
});

test('settings: mailing address required and validated; not exposed publicly', async () => {
    const d = mkDetailer(); withDet(d);
    assert.equal((await request(app).put('/api/campaigns/settings').set(auth(dUser)).send({ mailingAddress: 'x' })).status, 400);
    const r = await request(app).put('/api/campaigns/settings').set(auth(dUser)).send({ mailingAddress: '5 Oak Ave, Hays, KS 67601', replyTo: 'dan@x.com' });
    assert.equal(r.status, 200); assert.equal(d.emailSettings.mailingAddress, '5 Oak Ave, Hays, KS 67601');
    let seenSelect; const o = Detailer.find;
    Detailer.find = () => { const c = chain([]); c.select = s => { seenSelect = s; return c; }; return c; };
    await request(app).get('/api/detailers?zipCode=67601');
    Detailer.find = o;
    assert.ok(seenSelect.includes('-emailSettings'));
});

test('customers cannot use marketing endpoints', async () => {
    for (const p of ['/api/campaigns', '/api/links', '/api/contacts']) assert.equal((await request(app).get(p).set(auth(cUser))).status, 403, p);
});
