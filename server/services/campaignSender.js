// Sends email blasts in a way that survives restarts, crashes and deploys.
//  - Every customer is a CampaignRecipient row marked sent exactly once.
//  - A server must hold a short lease on a campaign to send it, so two servers never send the same one.
//  - If the server stops, the lease runs out and the next sweep carries on with whoever is still pending.
//  - Resend's idempotency key stops a batch that was accepted just before a crash from going out twice.
const { Campaign, CampaignRecipient, Contact, Detailer, Site } = require('../models');
const mailer = require('./mailer');
const { renderCampaignEmail } = require('./emailRenderer');
const { sign, publicBase } = require('./signing');

const BATCH = 100;
const MAX_ATTEMPTS = 3;
const LEASE_MS = 2 * 60 * 1000;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const SWEEP_MS = 60 * 1000;

const active = new Set();   // campaigns this process is working on right now
let stopping = false;
let timer = null;

async function refreshCounts(id) {
    const [sent, failed] = await Promise.all([
        CampaignRecipient.countDocuments({ campaign: id, status: 'sent' }),
        CampaignRecipient.countDocuments({ campaign: id, status: 'failed' })
    ]);
    await Campaign.updateOne({ _id: id }, { $set: { sentCount: sent, failedCount: failed } });
    return { sent, failed };
}

async function deliver(campaignId) {
    const id = String(campaignId);
    if (active.has(id) || stopping) return;
    active.add(id);
    try {
        const now = new Date();
        // Take the lease. Only one server can hold it at a time.
        const c = await Campaign.findOneAndUpdate(
            { _id: campaignId, status: 'sending', $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] },
            { $set: { leaseUntil: new Date(now.getTime() + LEASE_MS) } }, { new: true });
        if (!c) return;

        const detailer = await Detailer.findById(c.detailer);
        if (!detailer) { await Campaign.updateOne({ _id: c._id }, { $set: { status: 'failed' }, $unset: { leaseUntil: 1 } }); return; }
        const site = await Site.findOne({ detailer: c.detailer }).select('theme');
        const color = site && site.theme && site.theme.primary ? site.theme.primary : undefined;
        const base = publicBase();
        const replyTo = (detailer.emailSettings && detailer.emailSettings.replyTo) || undefined;

        while (!stopping) {
            const batch = await CampaignRecipient.find({ campaign: c._id, status: 'pending' }).sort({ _id: 1 }).limit(BATCH);
            if (!batch.length) break;

            // Anyone who unsubscribed after the send started is skipped
            const unsub = await Contact.find({ _id: { $in: batch.map(r => r.contact) }, unsubscribed: true }).select('_id');
            const out = new Set(unsub.map(u => String(u._id)));
            const skipped = batch.filter(r => out.has(String(r.contact)));
            const toSend = batch.filter(r => !out.has(String(r.contact)));
            if (skipped.length) await CampaignRecipient.updateMany({ _id: { $in: skipped.map(r => r._id) } }, { $set: { status: 'skipped' } });

            if (toSend.length) {
                const messages = toSend.map(r => {
                    const cid = String(c._id), tid = String(r.contact);
                    const unsubUrl = `${base}/u/${tid}.${sign('u', tid)}`;
                    const m = renderCampaignEmail({
                        campaign: c, detailer, contact: { name: r.name }, brandColor: color, unsubscribeUrl: unsubUrl,
                        trackUrl: i => `${base}/t/c/${cid}/${tid}/${i}/${sign('c', cid, tid, i)}`
                    });
                    return { to: r.email, subject: m.subject, html: m.html, text: m.text, fromName: detailer.businessName, replyTo,
                        headers: { 'List-Unsubscribe': `<${unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
                });
                // Same recipients + same attempt number = same key, so a retry after a crash cannot double send
                const key = `bac-${c._id}-${toSend[0]._id}-${toSend.length}-a${toSend[0].attempts || 0}`;
                let ok = false;
                try { ok = !!(await mailer.sendBatch(messages, { idempotencyKey: key })).ok; } catch (e) { ok = false; }

                const ids = toSend.map(r => r._id);
                if (ok) {
                    await CampaignRecipient.updateMany({ _id: { $in: ids } }, { $set: { status: 'sent', sentAt: new Date() } });
                } else {
                    await CampaignRecipient.updateMany({ _id: { $in: ids } }, { $inc: { attempts: 1 } });
                    await CampaignRecipient.updateMany({ _id: { $in: ids }, attempts: { $gte: MAX_ATTEMPTS } }, { $set: { status: 'failed' } });
                    await refreshCounts(c._id);
                    // Wait a few minutes before the sweep tries again
                    await Campaign.updateOne({ _id: c._id }, { $set: { leaseUntil: new Date(Date.now() + RETRY_DELAY_MS) } });
                    return;
                }
            }
            await refreshCounts(c._id);
            await Campaign.updateOne({ _id: c._id }, { $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } });
        }

        if (stopping) return;   // lease runs out shortly; the next server resumes
        const { sent } = await refreshCounts(c._id);
        await Campaign.updateOne({ _id: c._id }, { $set: { status: sent === 0 ? 'failed' : 'sent', sentAt: new Date() }, $unset: { leaseUntil: 1 } });
    } catch (error) {
        console.error('Campaign delivery error:', error.message);
    } finally {
        active.delete(id);
    }
}

// Finds email blasts that were interrupted (or are waiting to retry) and carries on with them
async function resumeStuck() {
    if (stopping || !mailer.ready()) return 0;
    const now = new Date();
    const stuck = await Campaign.find({ status: 'sending', $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] }).select('_id').limit(20);
    for (const c of stuck) deliver(c._id);   // each one runs on its own
    return stuck.length;
}

function start() {
    stopping = false;
    resumeStuck().catch(e => console.error('Resume error:', e.message));
    timer = setInterval(() => resumeStuck().catch(e => console.error('Resume error:', e.message)), SWEEP_MS);
    timer.unref();
}
function stop() { stopping = true; if (timer) clearInterval(timer); }

module.exports = { deliver, resumeStuck, start, stop, _reset: () => { stopping = false; active.clear(); } };
