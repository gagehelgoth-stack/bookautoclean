// Checks and cleans everything a detailer can put on their website.
// Returns { value } with only known, size-limited, safe fields, or { error } with a plain-language message.
const mongoose = require('mongoose');
const { TEMPLATES, PAYMENT_LABELS, SOCIAL_LABELS } = require('./siteRenderer');

const RESERVED_SLUGS = new Set(['admin', 'api', 'app', 'www', 'login', 'signup', 'dashboard', 'account', 'book', 'bookautoclean',
    'help', 'support', 'terms', 'privacy', 'about', 'blog', 'search', 'sitemap', 'static', 'assets', 'media', 's', 'detailers']);

const SOCIAL_HOSTS = {
    facebook: ['facebook.com', 'fb.com', 'fb.me'], instagram: ['instagram.com'], tiktok: ['tiktok.com'],
    youtube: ['youtube.com', 'youtu.be'], x: ['x.com', 'twitter.com'],
    google: ['google.com', 'g.page', 'goo.gl', 'maps.app.goo.gl'], yelp: ['yelp.com'],
    nextdoor: ['nextdoor.com'], linkedin: ['linkedin.com']
};

const PAYMENT_PATTERNS = {
    cashapp:   { re: /^\$?[A-Za-z][A-Za-z0-9_]{1,19}$/, hint: 'Cash App $Cashtag, like $DetailPro' },
    venmo:     { re: /^@?[A-Za-z0-9_-]{5,30}$/, hint: 'Venmo username, like @detail-pro' },
    paypal:    { re: /^[A-Za-z0-9._-]{3,40}$/, hint: 'PayPal.Me name (the part after paypal.me/)' },
    zelle:     { re: /^([^\s@]+@[^\s@]+\.[^\s@]{2,}|[0-9+()\-.\s]{7,20})$/, hint: 'the email or phone number linked to Zelle' },
    applecash: { re: /^([^\s@]+@[^\s@]+\.[^\s@]{2,}|[0-9+()\-.\s]{7,20})$/, hint: 'the phone or email linked to Apple Cash' },
    googlepay: { re: /^([^\s@]+@[^\s@]+\.[^\s@]{2,}|[0-9+()\-.\s]{7,20})$/, hint: 'the phone or email linked to Google Pay' },
    chime:     { re: /^\$?[A-Za-z][A-Za-z0-9_-]{1,29}$/, hint: 'ChimeSign, like $detailpro' },
    cash:      { re: null }, check: { re: null },
    other:     { re: /^[^<>]{1,80}$/, hint: 'a short note, like "Apple Pay in person"' }
};

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const OID = /^[a-f\d]{24}$/i;
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const text = (v, max) => (typeof v === 'string' ? v.replace(CTRL, '').replace(/\r\n/g, '\n').trim().slice(0, max) : '');
const over = (v, max) => typeof v === 'string' && v.replace(CTRL, '').trim().length > max;
const fail = error => ({ error });

function httpsUrl(v) {
    try {
        const u = new URL(String(v).trim());
        if (u.protocol !== 'https:' || u.username || u.password) return null;
        return u;
    } catch { return null; }
}
const hostMatches = (u, domains) => domains.some(d => u.hostname === d || u.hostname.endsWith('.' + d));

function slugify(name) {
    return String(name || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36);
}
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const slugProblem = slug => {
    if (!SLUG_RE.test(slug) || slug.includes('--')) return 'Web address must be 3 to 40 characters: letters, numbers and single dashes.';
    if (RESERVED_SLUGS.has(slug)) return 'That web address is reserved. Please choose another.';
    return null;
};

function sanitizeSite(b) {
    if (!b || typeof b !== 'object') return fail('Nothing to save');
    const v = {};
    const lim = (label, val, max) => {
        if (typeof val !== 'string') return null;
        if (val.replace(CTRL, '').trim().length > max) return `${label} must be ${max} characters or fewer`;
        return null;
    };
    const checkLen = (pairs) => { for (const [label, val, max] of pairs) { const e = lim(label, val, max); if (e) return e; } return null; };

    if (b.slug !== undefined) {
        const slug = text(b.slug, 40).toLowerCase();
        const e = slugProblem(slug); if (e) return fail(e);
        v.slug = slug;
    }
    if (b.template !== undefined) {
        if (!TEMPLATES[b.template]) return fail('Choose one of the three templates');
        v.template = b.template;
    }
    if (b.theme !== undefined) {
        const t = b.theme || {};
        v.theme = {};
        for (const k of ['primary', 'accent']) {
            if (t[k] === undefined || t[k] === '') v.theme[k] = '';
            else if (HEX.test(t[k])) v.theme[k] = t[k];
            else return fail('Colors must look like #1A2B3C');
        }
        if (t.font !== undefined && !['modern', 'classic', 'bold'].includes(t.font)) return fail('Choose a font style from the list');
        v.theme.font = t.font || 'modern';
    }
    for (const k of ['logo', 'heroImage']) {
        if (b[k] === undefined) continue;
        if (b[k] === '' || b[k] === null) v[k] = null;
        else if (OID.test(String(b[k]))) v[k] = String(b[k]);
        else return fail('Invalid image');
    }
    if (b.gallery !== undefined) {
        if (!Array.isArray(b.gallery) || b.gallery.length > 12 || !b.gallery.every(i => OID.test(String(i)))) return fail('The gallery can hold up to 12 photos');
        v.gallery = [...new Set(b.gallery.map(String))];
    }

    const e1 = checkLen([['Headline', b.headline, 90], ['Tagline', b.tagline, 200], ['About text', b.about, 2000], ['Button text', b.ctaLabel, 30], ['Hours note', b.hoursNote, 120]]);
    if (e1) return fail(e1);
    for (const [k, max] of [['headline', 90], ['tagline', 200], ['about', 2000], ['ctaLabel', 30], ['hoursNote', 120]]) {
        if (b[k] !== undefined) v[k] = text(b[k], max);
    }

    if (b.highlights !== undefined) {
        const h = b.highlights || {};
        const years = h.yearsInBusiness === '' || h.yearsInBusiness === undefined || h.yearsInBusiness === null ? undefined : Number(h.yearsInBusiness);
        if (years !== undefined && !(Number.isFinite(years) && years >= 0 && years <= 80)) return fail('Years in business must be between 0 and 80');
        const certs = h.certifications === undefined ? [] : h.certifications;
        if (!Array.isArray(certs) || certs.length > 8 || certs.some(c => typeof c !== 'string' || c.length > 60)) return fail('Add up to 8 certifications, each under 60 characters');
        v.highlights = {
            yearsInBusiness: years, certifications: certs.map(c => text(c, 60)).filter(Boolean)
        };
        for (const f of ['licensed', 'insured', 'mobileService', 'shopLocation', 'satisfactionGuarantee', 'ecoFriendly']) v.highlights[f] = h[f] === true;
    }

    if (b.contact !== undefined) {
        const c = b.contact || {};
        const phone = text(c.phone || '', 25), email = text(c.email || '', 120);
        if (phone && !/^[0-9+()\-.\s]{7,25}$/.test(phone)) return fail('Enter a valid phone number');
        if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(email)) return fail('Enter a valid email address');
        v.contact = { phone, email, showPhone: c.showPhone !== false, showEmail: c.showEmail === true };
    }

    if (b.payments !== undefined) {
        if (!Array.isArray(b.payments) || b.payments.length > 10) return fail('Add up to 10 payment options');
        const seen = new Set(); v.payments = [];
        for (const p of b.payments) {
            if (!p || !PAYMENT_PATTERNS[p.type]) return fail('Choose a payment option from the list');
            if (seen.has(p.type)) return fail(`${PAYMENT_LABELS[p.type]} is listed twice`);
            seen.add(p.type);
            const rule = PAYMENT_PATTERNS[p.type];
            const handle = text(p.handle || '', 80);
            if (rule.re) {
                if (!rule.re.test(handle)) return fail(`Enter ${rule.hint} for ${PAYMENT_LABELS[p.type]}`);
            } else if (handle) return fail(`${PAYMENT_LABELS[p.type]} does not need a username`);
            v.payments.push({ type: p.type, handle });
        }
    }

    if (b.socials !== undefined) {
        const s = b.socials || {}; v.socials = {};
        for (const k of Object.keys(SOCIAL_LABELS)) {
            if (!s[k]) continue;
            const u = httpsUrl(s[k]);
            if (!u || !hostMatches(u, SOCIAL_HOSTS[k])) return fail(`Paste the full https:// link to your ${SOCIAL_LABELS[k]} page`);
            if (u.href.length > 300) return fail(`The ${SOCIAL_LABELS[k]} link is too long`);
            v.socials[k] = u.href;
        }
    }
    if (b.links !== undefined) {
        if (!Array.isArray(b.links) || b.links.length > 6) return fail('Add up to 6 extra links');
        v.links = [];
        for (const l of b.links) {
            const u = l && httpsUrl(l.url); const label = text(l && l.label, 40);
            if (!u || !label || u.href.length > 300) return fail('Each extra link needs a name and a full https:// address');
            v.links.push({ label, url: u.href });
        }
    }

    if (b.hours !== undefined) {
        if (!Array.isArray(b.hours) || b.hours.length > 7) return fail('Hours must list up to 7 days');
        v.hours = [];
        for (const d of b.hours) {
            if (!d || !DAYS.includes(d.day)) return fail('Invalid day in hours');
            if (d.closed) v.hours.push({ day: d.day, closed: true });
            else if (TIME.test(d.start) && TIME.test(d.end) && d.start < d.end) v.hours.push({ day: d.day, closed: false, start: d.start, end: d.end });
            else return fail(`${d.day}: the closing time must be after the opening time`);
        }
    }

    if (b.testimonials !== undefined) {
        if (!Array.isArray(b.testimonials) || b.testimonials.length > 20) return fail('Add up to 20 testimonials');
        v.testimonials = [];
        for (const t of b.testimonials) {
            const body = text(t && t.text, 500);
            if (!body || over(t.text, 500)) return fail('Each testimonial needs text of 500 characters or fewer');
            const rating = t.rating === undefined || t.rating === '' || t.rating === null ? undefined : Number(t.rating);
            if (rating !== undefined && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) return fail('Testimonial ratings are 1 to 5 stars');
            v.testimonials.push({ name: text(t.name || '', 60), text: body, rating });
        }
    }
    if (b.faqs !== undefined) {
        if (!Array.isArray(b.faqs) || b.faqs.length > 12) return fail('Add up to 12 questions');
        v.faqs = [];
        for (const f of b.faqs) {
            const q = text(f && f.q, 150), a = text(f && f.a, 600);
            if (!q || !a || over(f.q, 150) || over(f.a, 600)) return fail('Each question needs an answer (question 150 characters, answer 600)');
            v.faqs.push({ q, a });
        }
    }
    if (b.customSections !== undefined) {
        if (!Array.isArray(b.customSections) || b.customSections.length > 5) return fail('Add up to 5 custom sections');
        v.customSections = [];
        for (const c of b.customSections) {
            const title = text(c && c.title, 60), body = text(c && c.body, 1500);
            if (!title || !body || over(c.title, 60) || over(c.body, 1500)) return fail('Each custom section needs a title (60 characters) and text (1,500 characters)');
            v.customSections.push({ title, body });
        }
    }
    if (b.sections !== undefined) {
        const s = b.sections || {}; v.sections = {};
        for (const k of ['services', 'about', 'gallery', 'testimonials', 'faq', 'area', 'hours', 'payments', 'socials']) v.sections[k] = s[k] !== false;
    }
    if (b.seo !== undefined) {
        const s = b.seo || {};
        if (over(s.title, 70) || over(s.description, 160)) return fail('Search title is limited to 70 characters and description to 160');
        v.seo = { title: text(s.title || '', 70), description: text(s.description || '', 160) };
    }
    return { value: v };
}

module.exports = { sanitizeSite, slugify, slugProblem, PAYMENT_PATTERNS, DAYS, RESERVED_SLUGS, isObjectId: id => mongoose.isValidObjectId(id) };
