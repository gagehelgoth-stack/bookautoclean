// Turns a detailer's saved website settings into one self-contained HTML page.
// Every value is escaped and every link is checked, and the page uses no JavaScript,
// so a detailer cannot inject code into a page customers visit.
const zipcodes = require('zipcodes');

const esc = v => String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const HEX = /^#[0-9a-fA-F]{6}$/;
const isHex = v => typeof v === 'string' && HEX.test(v);

function onColor(hex) {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
        c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? '#111111' : '#ffffff';
}

const TEMPLATES = {
    essential: { name: 'Essential', primary: '#0B2D63', accent: '#00B4F0', bg: '#f5f8fc', card: '#ffffff', text: '#15202b', muted: '#5a6b7d' },
    pro:       { name: 'Pro',       primary: '#111827', accent: '#F97316', bg: '#f3f4f6', card: '#ffffff', text: '#111827', muted: '#4b5563' },
    luxury:    { name: 'Luxury',    primary: '#0B0B0D', accent: '#C9A24B', bg: '#121214', card: '#1B1B1F', text: '#ECE7DC', muted: '#a8a193' }
};

const FONTS = {
    modern:  { body: '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif', head: '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif', weight: 700 },
    classic: { body: 'Georgia, "Times New Roman", serif', head: 'Georgia, "Times New Roman", serif', weight: 700 },
    bold:    { body: '"Helvetica Neue", Arial, sans-serif', head: '"Arial Black", "Helvetica Neue", Arial, sans-serif', weight: 900 }
};

const PAYMENT_LABELS = {
    cashapp: 'Cash App', venmo: 'Venmo', paypal: 'PayPal', zelle: 'Zelle', applecash: 'Apple Cash',
    googlepay: 'Google Pay', chime: 'Chime', cash: 'Cash', check: 'Check', other: 'Other'
};
const SOCIAL_LABELS = {
    facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', x: 'X',
    google: 'Google Business', yelp: 'Yelp', nextdoor: 'Nextdoor', linkedin: 'LinkedIn'
};

// Payment handles that can be turned into a pay link. The pattern is checked again here as a safety net.
function paymentLink(type, handle) {
    const h = String(handle || '').trim();
    if (type === 'cashapp' && /^\$?[A-Za-z][A-Za-z0-9_]{1,19}$/.test(h)) return `https://cash.app/$${h.replace(/^\$/, '')}`;
    if (type === 'venmo' && /^@?[A-Za-z0-9_-]{5,30}$/.test(h)) return `https://venmo.com/u/${h.replace(/^@/, '')}`;
    if (type === 'paypal' && /^[A-Za-z0-9._-]{3,40}$/.test(h)) return `https://paypal.me/${h}`;
    return null;
}

const safeHttps = u => {
    try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.href : null; } catch { return null; }
};

const paragraphs = text => String(text || '').split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
    .map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

const money = n => (Number(n) > 0 ? `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'Call for price');
const duration = m => {
    m = Number(m); if (!m) return '';
    const h = Math.floor(m / 60), r = m % 60;
    return h ? `${h} hr${r ? ' ' + r + ' min' : ''}` : `${r} min`;
};
const t12 = t => { const [h, m] = String(t).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const digits = p => String(p || '').replace(/[^\d+]/g, '');
const stars = n => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));

function css(t, theme, font) {
    const T = TEMPLATES[t];
    const primary = isHex(theme.primary) ? theme.primary : T.primary;
    const accent = isHex(theme.accent) ? theme.accent : T.accent;
    const F = FONTS[font] || FONTS.modern;
    const dark = t === 'luxury';
    return `
:root{--primary:${primary};--on-primary:${onColor(primary)};--accent:${accent};--on-accent:${onColor(accent)};--bg:${T.bg};--card:${T.card};--text:${T.text};--muted:${T.muted};--line:${dark ? 'rgba(255,255,255,.12)' : 'rgba(15,23,42,.1)'}}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--text);font-family:${F.body};line-height:1.6;-webkit-text-size-adjust:100%}
h1,h2,h3{font-family:${F.head};font-weight:${F.weight};line-height:1.2;margin:0}
a{color:inherit}img{max-width:100%;display:block}
.wrap{max-width:1040px;margin:0 auto;padding:0 20px}
.top{position:sticky;top:0;z-index:5;background:var(--primary);color:var(--on-primary)}
.top .wrap{display:flex;align-items:center;gap:16px;min-height:60px}
.brand{display:flex;align-items:center;gap:10px;font-family:${F.head};font-weight:${F.weight};text-decoration:none;font-size:18px}
.brand img{height:38px;width:auto;border-radius:6px}
nav{margin-left:auto;display:flex;gap:16px;font-size:14px;flex-wrap:wrap}
nav a{text-decoration:none;opacity:.85}nav a:hover{opacity:1;text-decoration:underline}
.btn{display:inline-block;padding:12px 22px;border-radius:999px;background:var(--accent);color:var(--on-accent);font-weight:700;text-decoration:none;border:2px solid var(--accent);font-size:15px}
.btn.ghost{background:transparent;color:inherit;border-color:currentColor}
.hero{position:relative;overflow:hidden;background:var(--primary);color:var(--on-primary)}
.hero .wrap{position:relative;z-index:1;padding-top:64px;padding-bottom:64px}
.hero h1{font-size:clamp(30px,5vw,50px);max-width:18ch}
.hero p.tag{font-size:18px;max-width:46ch;opacity:.9;margin:16px 0 24px}
.hero .actions{display:flex;gap:12px;flex-wrap:wrap}
.hero .rating{margin-top:20px;font-size:14px;opacity:.9}
.hero .rating b{color:var(--accent)}
.hero-img img{width:100%;height:100%;object-fit:cover}
section.block{padding:48px 0;border-top:1px solid var(--line)}
section.block h2{font-size:28px;margin-bottom:20px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(250px,1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px}
.card h3{font-size:18px;margin-bottom:6px}.card p{margin:6px 0;color:var(--muted);font-size:15px}
.price{font-size:22px;font-weight:800;color:var(--accent);margin-top:10px}
.meta{font-size:13px;color:var(--muted)}
.badges{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px}
.badge{border:1px solid var(--accent);color:var(--accent);padding:4px 12px;border-radius:999px;font-size:13px;font-weight:600}
.about p{max-width:70ch;margin:0 0 14px}
.gallery{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))}
.gallery img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px}
.quote .stars{color:var(--accent);letter-spacing:2px}.quote p{color:var(--text);font-style:italic}.quote b{font-size:14px}
details{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 18px;margin-bottom:10px}
summary{cursor:pointer;font-weight:700}details p{margin:10px 0 0;color:var(--muted)}
table.hours{border-collapse:collapse;width:100%;max-width:420px}table.hours td{padding:8px 0;border-bottom:1px solid var(--line)}table.hours td:last-child{text-align:right}
.pay{display:flex;gap:12px;flex-wrap:wrap}
.pay .btn,.pay .chip{min-width:150px;text-align:center}
.chip{display:inline-block;padding:12px 22px;border-radius:999px;border:2px solid var(--line);font-weight:600}
.notice{font-size:13px;color:var(--muted);margin-top:14px;max-width:62ch}
.chips{display:flex;gap:10px;flex-wrap:wrap}
.chips a{padding:8px 16px;border:1px solid var(--line);border-radius:999px;text-decoration:none;font-weight:600;background:var(--card)}
footer{padding:32px 0;border-top:1px solid var(--line);font-size:13px;color:var(--muted);text-align:center}
footer a{color:var(--accent)}
${t === 'essential' ? `
.hero{background:linear-gradient(180deg,var(--primary),color-mix(in srgb,var(--primary) 80%,#000))}
.hero .wrap{text-align:center}.hero h1,.hero p.tag{margin-left:auto;margin-right:auto}.hero .actions{justify-content:center}
.hero-img{max-width:760px;margin:0 auto;padding:0 20px 40px;position:relative;z-index:1}.hero-img img{border-radius:16px;aspect-ratio:16/8}
.hero.has-img .wrap{padding-bottom:32px}` : ''}
${t === 'pro' ? `
.hero{display:grid;grid-template-columns:1.1fr .9fr}
.hero .wrap{padding-top:80px;padding-bottom:80px;margin:0;max-width:none;padding-left:max(20px,calc((100vw - 1040px)/2 + 20px));padding-right:32px}
.hero h1{text-transform:uppercase;letter-spacing:.5px}
.hero-img{min-height:340px}
.hero::after{content:"";position:absolute;left:0;bottom:0;width:100%;height:6px;background:var(--accent)}
section.block h2{text-transform:uppercase;letter-spacing:1px;border-left:6px solid var(--accent);padding-left:12px}
.card{border-radius:6px;border-top:4px solid var(--accent)}
.btn{border-radius:4px;text-transform:uppercase;letter-spacing:.5px}.chip,.chips a,.badge{border-radius:4px}
@media(max-width:760px){.hero{grid-template-columns:1fr}.hero .wrap{padding-right:20px}.hero-img{min-height:220px}}` : ''}
${t === 'luxury' ? `
.top{background:#0B0B0D;color:#fff;border-bottom:1px solid var(--accent)}
.brand{letter-spacing:.14em;text-transform:uppercase;font-size:15px}
nav{text-transform:uppercase;letter-spacing:.12em;font-size:12px}
.hero{min-height:520px;display:flex;align-items:center;background:#0B0B0D;color:#fff}
.hero-img{position:absolute;inset:0}.hero-img img{opacity:.45}
.hero .wrap{text-align:center;width:100%}.hero h1,.hero p.tag{margin-left:auto;margin-right:auto}
.hero h1{font-weight:400;letter-spacing:.06em;text-transform:uppercase;max-width:22ch}
.hero .actions{justify-content:center}
.btn{background:transparent;color:var(--accent);border:1px solid var(--accent);border-radius:0;letter-spacing:.16em;text-transform:uppercase;font-size:12px;padding:14px 28px}
.btn:hover{background:var(--accent);color:var(--on-accent)}
section.block{padding:64px 0}section.block h2{font-weight:400;letter-spacing:.14em;text-transform:uppercase;font-size:22px;text-align:center;margin-bottom:32px}
section.block h2::after{content:"";display:block;width:56px;height:1px;background:var(--accent);margin:14px auto 0}
.card{border-radius:0;padding:26px}.card h3{font-weight:400;letter-spacing:.06em;font-size:19px}
.price{font-weight:400;font-size:24px}.badge,.chip,.chips a{border-radius:0}.gallery img{border-radius:0}
.about,.badges{text-align:center}.about p{margin-left:auto;margin-right:auto}.badges{justify-content:center}.pay,.chips{justify-content:center}
details{border-radius:0}table.hours{margin:0 auto}` : ''}
@media(max-width:700px){nav{display:none}.hero .wrap{padding-top:44px;padding-bottom:44px}}
@media print{.top{position:static}}`;
}

/**
 * @param {object} site      saved Site settings (plain object)
 * @param {object} detailer  { businessName, bio, location, serviceArea, services, rating }
 * @param {object} opts      { mediaBase: '' or 'https://api…', preview: boolean, canonical: string }
 */
function renderSite(site, detailer, opts = {}) {
    const template = TEMPLATES[site.template] ? site.template : 'essential';
    const theme = site.theme || {};
    const mediaBase = opts.mediaBase || '';
    const mediaUrl = id => (id && /^[a-f\d]{24}$/i.test(String(id)) ? `${mediaBase}/api/media/${id}` : null);
    const sec = Object.assign({ services: true, about: true, gallery: true, testimonials: true, faq: true, area: true, hours: true, payments: true, socials: true }, site.sections || {});

    const name = detailer.businessName || 'Your Business';
    const loc = detailer.location || {};
    const city = [loc.city, loc.state].filter(Boolean).join(', ');
    const contact = site.contact || {};
    const phone = contact.showPhone !== false ? digits(contact.phone) : '';
    const email = contact.showEmail && contact.email ? contact.email : '';
    const services = (detailer.services || []).filter(s => s && s.name);
    const logo = mediaUrl(site.logo);
    const hero = mediaUrl(site.heroImage);
    const gallery = (site.gallery || []).map(mediaUrl).filter(Boolean);
    const rating = detailer.rating && detailer.rating.count > 0 ? detailer.rating : null;

    const headline = site.headline || `${name}${city ? ` in ${city}` : ''}`;
    const tagline = site.tagline || detailer.bio || '';
    const ctaLabel = site.ctaLabel || 'Call to book';

    const payments = (site.payments || []).filter(p => p && PAYMENT_LABELS[p.type]);
    const socials = Object.keys(SOCIAL_LABELS).filter(k => safeHttps((site.socials || {})[k]));
    const links = (site.links || []).filter(l => l && l.label && safeHttps(l.url));
    const testimonials = (site.testimonials || []).filter(t => t && t.text);
    const faqs = (site.faqs || []).filter(f => f && f.q && f.a);
    const customs = (site.customSections || []).filter(c => c && c.title && c.body);
    const hours = (site.hours || []).filter(h => h && h.day);
    const h = site.highlights || {};

    const badges = [];
    if (h.yearsInBusiness) badges.push(`${h.yearsInBusiness}+ years in business`);
    if (h.licensed) badges.push('Licensed');
    if (h.insured) badges.push('Insured');
    if (h.mobileService) badges.push('Mobile service');
    if (h.shopLocation) badges.push('Shop location');
    if (h.satisfactionGuarantee) badges.push('Satisfaction guarantee');
    if (h.ecoFriendly) badges.push('Eco-friendly products');
    (h.certifications || []).filter(Boolean).forEach(c => badges.push(c));

    // Cities named from the service-area zip codes
    const areaCities = [...new Set((detailer.serviceArea || []).map(z => zipcodes.lookup(z)).filter(Boolean).map(z => `${z.city}, ${z.state}`))].slice(0, 30);

    const nav = [];
    if (sec.services && services.length) nav.push(['services', 'Services']);
    if (sec.about && (site.about || badges.length)) nav.push(['about', 'About']);
    if (sec.gallery && gallery.length) nav.push(['gallery', 'Gallery']);
    if (sec.testimonials && testimonials.length) nav.push(['reviews', 'Reviews']);
    if (sec.area) nav.push(['area', 'Area']);
    if (sec.payments && payments.length) nav.push(['pay', 'Pay']);
    nav.push(['contact', 'Contact']);

    const out = [];
    const block = (id, title, body) => out.push(`<section class="block" id="${id}"><div class="wrap"><h2>${esc(title)}</h2>${body}</div></section>`);

    if (sec.services && services.length) {
        block('services', 'Services & pricing', `<div class="grid">${services.map(s => `
<div class="card"><h3>${esc(s.name)}</h3>${s.description ? `<p>${esc(s.description)}</p>` : ''}
${s.duration ? `<div class="meta">About ${esc(duration(s.duration))}</div>` : ''}<div class="price">${esc(money(s.price))}</div></div>`).join('')}</div>`);
    }
    if (sec.about && (site.about || badges.length)) {
        block('about', `About ${name}`, `${badges.length ? `<div class="badges">${badges.map(b => `<span class="badge">${esc(b)}</span>`).join('')}</div>` : ''}<div class="about">${paragraphs(site.about)}</div>`);
    }
    if (sec.gallery && gallery.length) {
        block('gallery', 'Our work', `<div class="gallery">${gallery.map((u, i) => `<img src="${esc(u)}" alt="${esc(name)} work photo ${i + 1}" loading="lazy">`).join('')}</div>`);
    }
    if (sec.testimonials && testimonials.length) {
        block('reviews', 'What customers say', `<div class="grid">${testimonials.map(t => `
<div class="card quote">${t.rating ? `<div class="stars">${stars(t.rating)}</div>` : ''}<p>“${esc(t.text)}”</p>${t.name ? `<b>${esc(t.name)}</b>` : ''}</div>`).join('')}</div>
<p class="notice">Testimonials on this page were provided by the business.</p>`);
    }
    if (sec.faq && faqs.length) {
        block('faq', 'Questions & answers', faqs.map(f => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join(''));
    }
    if (sec.area) {
        block('area', 'Where we work', `<p>${city || loc.zipCode ? `Based in ${esc(city)}${loc.zipCode ? ` ${esc(loc.zipCode)}` : ''}.` : ''}</p>
${areaCities.length ? `<p>Also serving: ${areaCities.map(esc).join(' · ')}.</p>` : ''}${h.mobileService ? '<p>We come to you.</p>' : ''}`);
    }
    if (sec.hours && (hours.length || site.hoursNote)) {
        block('hours', 'Hours', `${hours.length ? `<table class="hours">${hours.map(d => `<tr><td>${esc(d.day)}</td><td>${d.closed ? 'Closed' : `${esc(t12(d.start))} – ${esc(t12(d.end))}`}</td></tr>`).join('')}</table>` : ''}${site.hoursNote ? `<p class="notice">${esc(site.hoursNote)}</p>` : ''}`);
    }
    if (sec.payments && payments.length) {
        block('pay', 'Ways to pay', `<div class="pay">${payments.map(p => {
            const link = paymentLink(p.type, p.handle);
            const label = PAYMENT_LABELS[p.type];
            const handle = p.handle ? ` ${esc(p.handle)}` : '';
            return link ? `<a class="btn" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Pay with ${esc(label)}</a>`
                : `<span class="chip">${esc(label)}${handle}</span>`;
        }).join('')}</div>
<p class="notice">Payments go directly to ${esc(name)}. Book Auto Clean does not process, hold or see these payments. Confirm the amount with your detailer before you pay.</p>`);
    }
    for (const c of customs) block(`s-${esc(c.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}`, c.title, `<div class="about">${paragraphs(c.body)}</div>`);

    const contactBits = [];
    if (phone) {
        contactBits.push(`<a class="btn" href="tel:${esc(phone)}">Call ${esc(contact.phone)}</a>`, `<a class="btn ghost" href="sms:${esc(phone)}">Text us</a>`);
    }
    if (email) contactBits.push(`<a class="btn ghost" href="mailto:${esc(email)}">Email</a>`);
    const social = socials.map(k => `<a href="${esc(safeHttps(site.socials[k]))}" target="_blank" rel="noopener noreferrer">${esc(SOCIAL_LABELS[k])}</a>`);
    links.forEach(l => social.push(`<a href="${esc(safeHttps(l.url))}" target="_blank" rel="noopener noreferrer nofollow">${esc(l.label)}</a>`));
    block('contact', 'Contact', `${contactBits.length ? `<div class="pay">${contactBits.join('')}</div>` : '<p>Contact details will appear here.</p>'}
${sec.socials && social.length ? `<h3 style="margin:28px 0 12px">Follow & find us</h3><div class="chips">${social.join('')}</div>` : ''}`);

    const cta = phone ? `<a class="btn" href="tel:${esc(phone)}">${esc(ctaLabel)}</a>` : `<a class="btn" href="#contact">${esc(ctaLabel)}</a>`;
    const secondary = sec.services && services.length ? '<a class="btn ghost" href="#services">See services</a>' : '';
    const title = site.seo && site.seo.title ? site.seo.title : `${name}${city ? ` | Auto Detailing in ${city}` : ''}`;
    const desc = (site.seo && site.seo.description) || tagline || `${name} auto detailing${city ? ` in ${city}` : ''}.`;

    const ld = {
        '@context': 'https://schema.org', '@type': 'LocalBusiness', name,
        description: desc, ...(city && { address: { '@type': 'PostalAddress', addressLocality: loc.city, addressRegion: loc.state, postalCode: loc.zipCode } }),
        ...(phone && { telephone: phone }), ...(opts.canonical && { url: opts.canonical }),
        ...(rating && { aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(rating.average), reviewCount: rating.count } })
    };
    const imgSrc = mediaBase ? `img-src 'self' data: ${esc(new URL(mediaBase).origin)}` : "img-src 'self' data:";

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${imgSrc}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
${opts.preview ? '<meta name="robots" content="noindex,nofollow">' : ''}${opts.canonical ? `<link rel="canonical" href="${esc(opts.canonical)}">` : ''}
${logo ? `<link rel="icon" href="${esc(logo)}">` : ''}
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">${hero ? `<meta property="og:image" content="${esc(hero)}">` : ''}
<style>${css(template, theme, site.theme && site.theme.font)}</style>
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head><body>
<header class="top"><div class="wrap"><a class="brand" href="#">${logo ? `<img src="${esc(logo)}" alt="${esc(name)} logo">` : ''}<span>${esc(name)}</span></a>
<nav>${nav.map(([id, label]) => `<a href="#${id}">${esc(label)}</a>`).join('')}</nav></div></header>
<div class="hero${hero ? ' has-img' : ''}">
<div class="wrap"><h1>${esc(headline)}</h1>${tagline ? `<p class="tag">${esc(tagline)}</p>` : ''}
<div class="actions">${cta}${secondary}</div>
${rating ? `<div class="rating"><b>${stars(rating.average)}</b> ${esc(Number(rating.average).toFixed(1))} from ${esc(rating.count)} verified Book Auto Clean review${rating.count === 1 ? '' : 's'}</div>` : ''}</div>
${hero ? `<div class="hero-img"><img src="${esc(hero)}" alt="${esc(name)}"></div>` : ''}
</div>
<main>${out.join('\n')}</main>
<footer><div class="wrap"><p>© ${new Date().getFullYear()} ${esc(name)}. Website powered by <a href="https://bookautoclean.com" rel="noopener">Book Auto Clean</a>.</p></div></footer>
</body></html>`;
}

module.exports = { renderSite, esc, paymentLink, safeHttps, TEMPLATES, PAYMENT_LABELS, SOCIAL_LABELS };
