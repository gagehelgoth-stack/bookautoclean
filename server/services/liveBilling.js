// One place that decides whether a detailer's listing is live. A listing is live when it is free
// (comped by the owner) or the subscription is paid up and the detailer is not in a paused stretch.
const PAID_STATUSES = ['active', 'trialing'];

const isPaid = b => !!b && (b.comped === true || PAID_STATUSES.includes(b.subscriptionStatus));
const isPausedAt = (b, now = new Date()) => !!b && !b.comped && !!b.pauseStartsAt && !!b.pauseResumesAt
    && new Date(b.pauseStartsAt) <= now && now < new Date(b.pauseResumesAt);
const isLive = (b, now = new Date()) => isPaid(b) && !isPausedAt(b, now);

// Same rule as a database filter, for search and public pages
function liveFilter(now = new Date()) {
    return {
        $or: [
            { 'billing.comped': true },
            {
                'billing.subscriptionStatus': { $in: PAID_STATUSES },
                $or: [{ 'billing.pauseStartsAt': null }, { 'billing.pauseStartsAt': { $gt: now } }, { 'billing.pauseResumesAt': { $lte: now } }]
            }
        ]
    };
}

// Calendar months, keeping the day of the month (Jan 31 + 1 month = Feb 28)
function addMonths(date, n) {
    const r = new Date(date), day = r.getUTCDate();
    r.setUTCDate(1); r.setUTCMonth(r.getUTCMonth() + n);
    const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
    r.setUTCDate(Math.min(day, last));
    return r;
}

module.exports = { isPaid, isPausedAt, isLive, liveFilter, addMonths, PAID_STATUSES };
