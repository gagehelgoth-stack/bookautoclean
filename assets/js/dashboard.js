// Detailer dashboard. All text from the server is inserted as text, never as HTML.
(function () {
    var E = BAC.el, api = BAC.api;
    var $ = function (id) { return document.getElementById(id); };
    var S = { cfg: null, det: null, site: null, billing: null, suggested: '', tab: 'business', draft: null, templates: [] };
    var DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    var TABS = [['business', 'Business'], ['website', 'Website builder'], ['customers', 'Customers'], ['email', 'Email'], ['links', 'Tracking links'], ['billing', 'Billing and publish']];

    if (!BAC.getToken()) return location.replace('login.html');
    $('out').onclick = BAC.logout;

    // ---------- small UI helpers ----------
    function notice(text, kind, host) {
        var h = host || $('alerts'); h.textContent = '';
        if (text) h.appendChild(E('div', { class: 'msg ' + (kind || 'info'), text: text }));
    }
    function field(label, ctl, hint) { return E('div', {}, E('label', { text: label }), ctl, hint ? E('p', { class: 'hint', text: hint }) : null); }
    function input(obj, key, o) {
        o = o || {};
        var i = E('input', { type: o.type || 'text', maxlength: o.max, placeholder: o.ph || '', value: obj[key] == null ? '' : obj[key], min: o.min, step: o.step });
        i.addEventListener('input', function () { obj[key] = i.value; if (o.on) o.on(); });
        return i;
    }
    function area(obj, key, o) {
        o = o || {};
        var t = E('textarea', { maxlength: o.max, placeholder: o.ph || '', rows: o.rows || 4 }); t.value = obj[key] || '';
        t.addEventListener('input', function () { obj[key] = t.value; if (o.on) o.on(); });
        return t;
    }
    function select(obj, key, options, on) {
        var s = E('select');
        options.forEach(function (op) { s.appendChild(E('option', { value: op[0], text: op[1] })); });
        s.value = obj[key] == null ? options[0][0] : obj[key];
        s.addEventListener('change', function () { obj[key] = s.value; if (on) on(); });
        return s;
    }
    function check(obj, key, label, on) {
        var c = E('input', { type: 'checkbox' }); c.checked = !!obj[key];
        c.addEventListener('change', function () { obj[key] = c.checked; if (on) on(); });
        return E('label', { class: 'check' }, c, E('span', { text: label }));
    }
    function card(title, sub) { return E('div', { class: 'card' }, E('h2', { text: title }), sub ? E('p', { class: 'sub', text: sub }) : null); }
    function btn(text, fn, cls) { return E('button', { type: 'button', class: 'btn ' + (cls || ''), text: text, onclick: fn }); }
    function money(c) { return '$' + (c / 100).toFixed(c % 100 ? 2 : 0); }
    function dateStr(d) { return d ? new Date(d).toLocaleDateString() : ''; }

    // A list the user can add to and remove from. defs: [{key,label,type,options,max,ph}]
    function repeater(host, list, defs, blank, max, addText, on) {
        function draw() {
            host.textContent = '';
            list.forEach(function (item, i) {
                var grid = E('div', { class: 'row' });
                defs.forEach(function (d) {
                    var ctl = d.type === 'textarea' ? area(item, d.key, { max: d.max, ph: d.ph, rows: 3, on: on })
                        : d.type === 'select' ? select(item, d.key, d.options, on)
                        : input(item, d.key, { max: d.max, ph: d.ph, type: d.type, on: on, min: d.min });
                    grid.appendChild(field(d.label, ctl));
                });
                host.appendChild(E('div', { class: 'rep' }, grid, E('div', { class: 'acts' }, btn('Remove', function () { list.splice(i, 1); draw(); on(); }, 'small danger'))));
            });
            if (list.length < max) host.appendChild(btn(addText, function () { list.push(blank()); draw(); on(); }, 'small ghost'));
        }
        draw();
    }

    function download(path, filename) {
        return fetch(BAC.BASE + path, { headers: { Authorization: 'Bearer ' + BAC.getToken() } }).then(function (r) {
            if (!r.ok) throw new Error('Download failed');
            return r.blob();
        }).then(function (b) {
            var a = E('a', { href: URL.createObjectURL(b), download: filename }); document.body.appendChild(a); a.click(); a.remove();
        }).catch(function (e) { notice(e.message, 'err'); });
    }

    // ---------- loading ----------
    function loadAll() {
        return api('/api/auth/me').then(function (r) {
            if (r.user.role !== 'detailer') return location.replace(r.user.role === 'admin' ? 'admin.html' : 'account.html');
            $('who').textContent = r.user.email; S.user = r.user;
            return Promise.all([
                api('/api/sites/config'),
                api('/api/detailers/me').catch(function () { return { data: null }; })
            ]);
        }).then(function (res) {
            if (!res) return;
            S.cfg = res[0].data; S.det = res[1].data;
            if (!S.det) { S.tab = 'business'; return; }
            return Promise.all([
                api('/api/sites/me').then(function (r) { S.site = r.data; S.suggested = r.suggestedSlug; }),
                refreshBilling()
            ]);
        }).then(function () { if (S.cfg) { if (!S.site) S.site = blankSite(); normalizeSite(); render(); } });
    }
    function refreshBilling() { return api('/api/billing/status').then(function (r) { S.billing = r.data; }).catch(function () { S.billing = null; }); }

    function blankSite() {
        return { template: 'essential', theme: { primary: '', accent: '', font: 'modern' }, headline: '', tagline: '', about: '', ctaLabel: 'Call to book',
            highlights: { certifications: [] }, contact: { phone: '', email: '', showPhone: true, showEmail: false }, payments: [], socials: {}, links: [], hours: [], hoursNote: '',
            testimonials: [], faqs: [], customSections: [], gallery: [], sections: {}, seo: { title: '', description: '' }, published: false, _new: true };
    }
    function normalizeSite() {
        var s = S.site; s.theme = s.theme || {}; s.highlights = s.highlights || {}; s.highlights.certifications = s.highlights.certifications || [];
        s.contact = s.contact || {}; s.payments = s.payments || []; s.socials = s.socials || {}; s.links = s.links || []; s.hours = s.hours || [];
        s.testimonials = s.testimonials || []; s.faqs = s.faqs || []; s.customSections = s.customSections || []; s.gallery = s.gallery || [];
        s.sections = s.sections || {}; s.seo = s.seo || {};
        ['services', 'about', 'gallery', 'testimonials', 'faq', 'area', 'hours', 'payments', 'socials'].forEach(function (k) { if (s.sections[k] === undefined) s.sections[k] = true; });
    }

    // ---------- shell ----------
    function render() { renderChecklist(); renderTabs(); renderPanel(); }
    function renderTabs() {
        var t = $('tabs'); t.textContent = '';
        TABS.forEach(function (x) {
            t.appendChild(E('button', { type: 'button', role: 'tab', 'aria-selected': S.tab === x[0], text: x[1], onclick: function () {
                if (!S.det && x[0] !== 'business') return notice('Save your business details first.', 'info');
                saveNowIfDirty().then(function () { return x[0] === 'billing' ? refreshBilling() : null; }).then(function () { S.tab = x[0]; render(); });
            } }));
        });
    }
    function renderChecklist() {
        var c = $('checklist'); c.textContent = ''; c.appendChild(E('h2', { text: 'Get your business live' }));
        var b = S.billing || {}, d = S.det;
        function step(title, state, text, tab) {
            return E('li', {}, E('span', { class: 'pill ' + (state ? 'done' : 'todo'), text: state ? 'Done' : 'To do' }), E('div', { class: 't', text: title }), E('div', { class: 's', text: text }),
                tab && !state ? E('p', { style: 'margin-top:8px' }, btn('Go', function () { S.tab = tab; render(); }, 'small ghost')) : null);
        }
        c.appendChild(E('ul', { class: 'steps' },
            step('1. Business details', !!d, 'Name, zip code and services.', 'business'),
            step('2. Approval', d && d.status === 'approved', d && d.status === 'suspended' ? 'Your listing is suspended. Contact Book Auto Clean.' : 'We review new listings. This is quick.', null),
            step('3. Start your listing', b.listingActive, b.comped ? 'Free listing from Book Auto Clean.' : b.paused ? 'Paused until ' + dateStr(b.pauseResumesAt) + '.' : 'Just ' + money(b.listingPriceCents || 300) + ' a month, paid at the start of each month. Pause or cancel anytime.', 'billing'),
            step('4. Your website (optional)', b.siteSlug, 'Design it free. Pay once to publish: ' + money(S.cfg.builderPrices.essential) + ' Essential, ' + money(S.cfg.builderPrices.pro) + ' Pro, ' + money(S.cfg.builderPrices.luxury) + ' Luxury.', 'website')));
    }
    function renderPanel() {
        var p = $('panels'); p.textContent = '';
        ({ business: panelBusiness, website: panelWebsite, customers: panelCustomers, email: panelEmail, links: panelLinks, billing: panelBilling })[S.tab](p);
    }

    // ---------- Business ----------
    function panelBusiness(p) {
        var d = S.det || { businessName: '', bio: '', website: '', serviceArea: [], services: [], location: {} };
        var f = { businessName: d.businessName, zipCode: (d.location || {}).zipCode || '', bio: d.bio || '', website: d.website || '', experience: d.experience == null ? '' : d.experience,
            areaText: (d.serviceArea || []).join(', '), services: (d.services || []).map(function (s) { return { name: s.name, description: s.description || '', price: s.price, duration: s.duration || '' }; }) };
        var c = card('Business details', 'These show in search results on Book Auto Clean, so customers near you can find you.');
        var msg = E('div', { role: 'alert' });
        c.appendChild(E('div', { class: 'row' }, field('Business name', input(f, 'businessName', { max: 100 })), field('Business zip code', input(f, 'zipCode', { max: 5, ph: '67601' }), 'Customers within about 25 miles will find you.')));
        c.appendChild(field('Short description', area(f, 'bio', { max: 500 }), 'Up to 500 characters.'));
        c.appendChild(E('div', { class: 'row' },
            field('Your own website (optional)', input(f, 'website', { type: 'url', max: 300, ph: 'https://' }), 'Already have one? Customers get a link to it. No website? Use the Website builder tab.'),
            field('Years of experience', input(f, 'experience', { type: 'number', min: 0 }))));
        c.appendChild(field('Other zip codes you serve', area(f, 'areaText', { rows: 2, ph: '67602, 67667' }), 'Separate with commas. You will show up for customers in these zip codes too.'));
        c.appendChild(E('h3', { text: 'Services and pricing' }));
        var host = E('div'); c.appendChild(host);
        repeater(host, f.services, [
            { key: 'name', label: 'Service', max: 80, ph: 'Full detail' }, { key: 'price', label: 'Price ($)', type: 'number', min: 0 },
            { key: 'duration', label: 'Minutes (optional)', type: 'number', min: 0 }, { key: 'description', label: 'Description (optional)', max: 300 }
        ], function () { return { name: '', description: '', price: '', duration: '' }; }, 40, 'Add a service', function () {});
        c.appendChild(msg);
        c.appendChild(btn(S.det ? 'Save business details' : 'Create my listing', function () {
            var zips = f.areaText.split(/[\s,]+/).filter(Boolean);
            var body = { businessName: f.businessName.trim(), zipCode: f.zipCode.trim(), bio: f.bio.trim(), website: f.website.trim(), serviceArea: zips,
                services: f.services.filter(function (s) { return s.name.trim(); }).map(function (s) {
                    var o = { name: s.name.trim(), price: Number(s.price || 0) };
                    if (s.description && s.description.trim()) o.description = s.description.trim();
                    if (s.duration !== '' && Number(s.duration) > 0) o.duration = Number(s.duration);
                    return o;
                }) };
            if (f.experience !== '') body.experience = Number(f.experience);
            api(S.det ? '/api/detailers/me' : '/api/detailers', { method: S.det ? 'PUT' : 'POST', body: body }).then(function (r) {
                var first = !S.det; S.det = r.data; notice('', null, msg); notice(first ? 'Your listing is created. Next, start your listing in Billing, or build a website.' : 'Saved.', 'ok');
                return refreshBilling().then(function () { return first ? api('/api/sites/me').then(function (x) { S.site = x.data || blankSite(); S.suggested = x.suggestedSlug; normalizeSite(); }) : null; }).then(render);
            }).catch(function (e) { notice(e.message, 'err', msg); });
        }, 'navy'));
        p.appendChild(c);
    }

    // ---------- Website builder ----------
    var saveTimer = null, dirty = false, saving = Promise.resolve();
    function markDirty() { dirty = true; setStatus('Unsaved changes'); clearTimeout(saveTimer); saveTimer = setTimeout(saveSite, 1500); }
    function setStatus(t, bad) { var s = $('savestatus'); if (s) { s.textContent = t; s.style.color = bad ? 'var(--bad)' : 'var(--muted)'; } }
    function saveNowIfDirty() { clearTimeout(saveTimer); return dirty ? saveSite() : Promise.resolve(); }

    function sitePayload() {
        var s = S.site, h = s.highlights;
        var out = { template: s.template, theme: { primary: s.theme.primary || '', accent: s.theme.accent || '', font: s.theme.font || 'modern' },
            logo: s.logo || null, heroImage: s.heroImage || null, gallery: s.gallery, headline: s.headline || '', tagline: s.tagline || '', about: s.about || '', ctaLabel: s.ctaLabel || '',
            highlights: { licensed: !!h.licensed, insured: !!h.insured, mobileService: !!h.mobileService, shopLocation: !!h.shopLocation, satisfactionGuarantee: !!h.satisfactionGuarantee, ecoFriendly: !!h.ecoFriendly,
                certifications: certList(), yearsInBusiness: h.yearsInBusiness === '' || h.yearsInBusiness == null ? undefined : Number(h.yearsInBusiness) },
            contact: { phone: s.contact.phone || '', email: s.contact.email || '', showPhone: s.contact.showPhone !== false, showEmail: !!s.contact.showEmail },
            payments: s.payments.filter(function (x) { var m = S.cfg.payments.filter(function (c) { return c.id === x.type; })[0]; return x.type && (!(m && m.needsHandle) || (x.handle || '').trim()); }).map(function (x) { return { type: x.type, handle: x.handle || '' }; }),
            socials: s.socials, links: s.links.filter(function (l) { return l.label && l.url; }), hours: s.hours, hoursNote: s.hoursNote || '',
            testimonials: s.testimonials.filter(function (t) { return (t.text || '').trim(); }).map(function (t) { return { name: t.name || '', text: t.text, rating: t.rating ? Number(t.rating) : undefined }; }),
            faqs: s.faqs.filter(function (f) { return f.q && f.a; }), customSections: s.customSections.filter(function (c) { return c.title && c.body; }),
            sections: s.sections, seo: { title: s.seo.title || '', description: s.seo.description || '' } };
        if (s._slug) out.slug = s._slug;
        return out;
    }
    function certList() { var h = S.site.highlights; return (h._certText !== undefined ? h._certText : (h.certifications || []).join(', ')).split(',').map(function (x) { return x.trim(); }).filter(Boolean); }

    function saveSite() {
        clearTimeout(saveTimer); dirty = false; setStatus('Saving...');
        saving = saving.then(function () {
            var payload = sitePayload();
            return api('/api/sites/me', { method: 'PUT', body: payload }).then(function (r) {
                var keep = S.site; S.site = r.data; S.site._new = false; normalizeSite(); S.site.highlights._certText = keep.highlights._certText; S.site._slug = undefined;
                setStatus('All changes saved'); refreshPreview();
            }).catch(function (e) { dirty = true; setStatus(e.message, true); });
        });
        return saving;
    }

    function refreshPreview() {
        var f = $('previewFrame'); if (!f || S.site._new) return;
        api('/api/sites/me/preview', { text: true }).then(function (html) { f.srcdoc = html; }).catch(function () {});
    }

    function uploader(label, onId, multi) {
        var fi = E('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' }); var m = E('div', { class: 'hint' });
        fi.addEventListener('change', function () {
            var f = fi.files[0]; if (!f) return;
            if (['image/png', 'image/jpeg', 'image/webp'].indexOf(f.type) < 0) { m.textContent = 'Use a PNG, JPG or WebP image.'; return; }
            if (f.size > 2 * 1024 * 1024) { m.textContent = 'That image is over 2 MB. Please choose a smaller one.'; return; }
            m.textContent = 'Uploading...';
            api('/api/media', { method: 'POST', raw: f, contentType: f.type }).then(function (r) { m.textContent = ''; fi.value = ''; onId(r.data.id); markDirty(); })
                .catch(function (e) { m.textContent = e.message; });
        });
        return E('div', {}, E('label', { text: label }), fi, E('p', { class: 'hint', text: 'PNG, JPG or WebP, up to 2 MB.' }), m);
    }
    function thumbs(ids, onRemove) {
        var w = E('div', { class: 'thumbs' });
        ids.forEach(function (id) { w.appendChild(E('div', { class: 't' }, E('img', { src: BAC.BASE + '/api/media/' + id, alt: '' }), E('button', { type: 'button', 'aria-label': 'Remove image', text: 'x', onclick: function () { onRemove(id); } }))); });
        return w;
    }

    function panelWebsite(p) {
        var s = S.site;
        if (s.highlights._certText === undefined) s.highlights._certText = (s.highlights.certifications || []).join(', ');
        p.appendChild(E('div', { class: 'msg info', text: 'Design everything for free. You only pay when you publish. Your services and prices come from the Business tab.' }));
        var left = E('div'), right = E('div', { class: 'preview' });

        // Template
        var t = card('1. Choose a template', 'Three looks, from simple to luxury. You can switch any time.');
        var tpl = E('div', { class: 'tpl' });
        var blurbs = { essential: 'Clean and bright. Simple and easy to read.', pro: 'Bold and modern. Strong headlines and color.', luxury: 'Dark and elegant. For high-end detailing.' };
        S.cfg.templates.forEach(function (x) {
            var r = E('input', { type: 'radio', name: 'tpl', value: x.id }); r.checked = s.template === x.id;
            var lab = E('label', { class: s.template === x.id ? 'on' : '' }, E('div', { class: 'sw' }, E('i', { style: 'background:' + x.primary }), E('i', { style: 'background:' + x.accent })), r, E('span', { text: ' ' + x.name + ' - ' + money(S.cfg.builderPrices[x.id]) + ' one time' }), E('small', { text: blurbs[x.id] }));
            r.addEventListener('change', function () { s.template = x.id; Array.prototype.forEach.call(tpl.children, function (n) { n.className = ''; }); lab.className = 'on'; markDirty(); });
            tpl.appendChild(lab);
        });
        t.appendChild(tpl);
        t.appendChild(E('p', { class: 'hint', text: 'Design for free. You pay the one-time price of your template when you publish. Switch to a higher template later and you only pay the difference.' }));
        t.appendChild(E('div', { class: 'row' }, field('Main color', colorInput(s.theme, 'primary', '#0B2D63'), 'Header and hero background.'), field('Accent color', colorInput(s.theme, 'accent', '#00B4F0'), 'Buttons and highlights.'),
            field('Font style', select(s.theme, 'font', [['modern', 'Modern'], ['classic', 'Classic serif'], ['bold', 'Bold']], markDirty))));
        t.appendChild(btn('Reset colors to template', function () { s.theme.primary = ''; s.theme.accent = ''; markDirty(); renderPanel(); }, 'small ghost'));
        left.appendChild(t);

        // Images
        var im = card('2. Logo and photos');
        var logoWrap = E('div'), heroWrap = E('div'), galWrap = E('div');
        function drawImages() {
            logoWrap.textContent = ''; heroWrap.textContent = ''; galWrap.textContent = '';
            logoWrap.appendChild(uploader('Logo', function (id) { s.logo = id; drawImages(); }));
            if (s.logo) logoWrap.appendChild(thumbs([s.logo], function () { s.logo = null; drawImages(); markDirty(); }));
            heroWrap.appendChild(uploader('Main banner photo', function (id) { s.heroImage = id; drawImages(); }));
            if (s.heroImage) heroWrap.appendChild(thumbs([s.heroImage], function () { s.heroImage = null; drawImages(); markDirty(); }));
            if (s.gallery.length < 12) galWrap.appendChild(uploader('Work photos (up to 12)', function (id) { s.gallery.push(id); drawImages(); }));
            galWrap.appendChild(thumbs(s.gallery, function (id) { s.gallery = s.gallery.filter(function (x) { return x !== id; }); drawImages(); markDirty(); }));
        }
        drawImages(); im.appendChild(logoWrap); im.appendChild(heroWrap); im.appendChild(galWrap); left.appendChild(im);

        // Words
        var w = card('3. Your words');
        w.appendChild(field('Headline', input(s, 'headline', { max: 90, ph: 'Showroom shine at your driveway', on: markDirty })));
        w.appendChild(field('Tagline', input(s, 'tagline', { max: 200, on: markDirty })));
        w.appendChild(field('About your business', area(s, 'about', { max: 2000, rows: 6, on: markDirty }), 'Leave a blank line between paragraphs.'));
        w.appendChild(field('Main button text', input(s, 'ctaLabel', { max: 30, on: markDirty })));
        w.appendChild(E('h3', { text: 'Badges' }));
        w.appendChild(E('div', { class: 'row' }, field('Years in business', input(s.highlights, 'yearsInBusiness', { type: 'number', min: 0, on: markDirty })), field('Certifications (comma separated)', input(s.highlights, '_certText', { max: 300, on: markDirty }))));
        [['licensed', 'Licensed'], ['insured', 'Insured'], ['mobileService', 'Mobile service (we come to you)'], ['shopLocation', 'Shop location'], ['satisfactionGuarantee', 'Satisfaction guarantee'], ['ecoFriendly', 'Eco-friendly products']].forEach(function (x) { w.appendChild(check(s.highlights, x[0], x[1], markDirty)); });
        left.appendChild(w);

        // Contact + payments
        var co = card('4. Contact and payments');
        co.appendChild(E('div', { class: 'row' }, field('Phone', input(s.contact, 'phone', { type: 'tel', max: 25, on: markDirty })), field('Email', input(s.contact, 'email', { type: 'email', max: 120, on: markDirty }))));
        co.appendChild(check(s.contact, 'showPhone', 'Show a call and text button', markDirty));
        co.appendChild(check(s.contact, 'showEmail', 'Show my email address (spammers can see it)', markDirty));
        co.appendChild(E('h3', { text: 'Ways customers can pay you' }));
        co.appendChild(E('div', { class: 'msg info', text: 'Customers pay you directly. Book Auto Clean never touches, holds or sees these payments, and we never ask for passwords or bank details. Only enter your public username.' }));
        var payHost = E('div'); co.appendChild(payHost); drawPayments(payHost);
        left.appendChild(co);

        // Socials
        var so = card('5. Social media and links', 'Send customers to your pages so they can follow you.');
        S.cfg.socials.forEach(function (x) { so.appendChild(field(x.label, input(s.socials, x.id, { type: 'url', max: 300, ph: 'https://', on: markDirty }))); });
        so.appendChild(E('h3', { text: 'Extra links' }));
        var lh = E('div'); so.appendChild(lh);
        repeater(lh, s.links, [{ key: 'label', label: 'Button name', max: 40 }, { key: 'url', label: 'Address (https://)', max: 300, type: 'url' }], function () { return { label: '', url: '' }; }, 6, 'Add a link', markDirty);
        left.appendChild(so);

        // Hours
        var ho = card('6. Hours');
        var hh = E('div'); ho.appendChild(hh); drawHours(hh);
        ho.appendChild(field('Note (optional)', input(s, 'hoursNote', { max: 120, ph: 'Evenings by appointment', on: markDirty })));
        left.appendChild(ho);

        // Extras
        var ex = card('7. Reviews, questions and extra sections');
        ex.appendChild(E('h3', { text: 'Customer testimonials' }));
        ex.appendChild(E('p', { class: 'hint', text: 'Only add real testimonials from real customers. The page labels them as provided by your business.' }));
        var th = E('div'); ex.appendChild(th);
        repeater(th, s.testimonials, [{ key: 'name', label: 'Customer name', max: 60 }, { key: 'rating', label: 'Stars', type: 'select', options: [['', 'No stars'], ['5', '5'], ['4', '4'], ['3', '3'], ['2', '2'], ['1', '1']] }, { key: 'text', label: 'What they said', type: 'textarea', max: 500 }],
            function () { return { name: '', rating: '5', text: '' }; }, 20, 'Add a testimonial', markDirty);
        ex.appendChild(E('h3', { text: 'Frequently asked questions' }));
        var fh = E('div'); ex.appendChild(fh);
        repeater(fh, s.faqs, [{ key: 'q', label: 'Question', max: 150 }, { key: 'a', label: 'Answer', type: 'textarea', max: 600 }], function () { return { q: '', a: '' }; }, 12, 'Add a question', markDirty);
        ex.appendChild(E('h3', { text: 'Your own sections' }));
        ex.appendChild(E('p', { class: 'hint', text: 'Add anything else customers should know: packages, policies, fleet work, gift cards.' }));
        var ch = E('div'); ex.appendChild(ch);
        repeater(ch, s.customSections, [{ key: 'title', label: 'Section title', max: 60 }, { key: 'body', label: 'Text', type: 'textarea', max: 1500 }], function () { return { title: '', body: '' }; }, 5, 'Add a section', markDirty);
        left.appendChild(ex);

        // Visibility + address + SEO
        var vi = card('8. Show or hide sections, web address and search');
        [['services', 'Services and pricing'], ['about', 'About'], ['gallery', 'Photo gallery'], ['testimonials', 'Testimonials'], ['faq', 'Questions'], ['area', 'Where we work'], ['hours', 'Hours'], ['payments', 'Ways to pay'], ['socials', 'Social links']]
            .forEach(function (x) { vi.appendChild(check(s.sections, x[0], 'Show: ' + x[1], markDirty)); });
        var slugIn = E('input', { type: 'text', maxlength: 40, value: s.slug || S.suggested || '', disabled: s.published ? true : undefined }); var slugMsg = E('p', { class: 'hint', text: s.slug ? '' : 'Your page will be at this address.' });
        slugIn.addEventListener('change', function () {
            var v = slugIn.value.trim().toLowerCase(); slugIn.value = v;
            api('/api/sites/slug-available?slug=' + encodeURIComponent(v)).then(function (r) { slugMsg.textContent = r.available ? 'Available.' : r.reason; if (r.available) { s._slug = v; if (!s._new) s.slug = v; markDirty(); } });
        });
        if (s._new && S.suggested) s._slug = undefined;
        vi.appendChild(E('h3', { text: 'Web address' }));
        vi.appendChild(field('Address', slugIn, s.published ? 'Unpublish to change your address.' : 'Letters, numbers and dashes only.')); vi.appendChild(slugMsg);
        vi.appendChild(E('h3', { text: 'How you look on Google' }));
        vi.appendChild(field('Page title (optional)', input(s.seo, 'title', { max: 70, on: markDirty })));
        vi.appendChild(field('Description (optional)', input(s.seo, 'description', { max: 160, on: markDirty })));
        left.appendChild(vi);

        // Preview
        var dev = E('div', { class: 'seg', style: 'max-width:260px' });
        var frameWrap = E('div', { class: 'frame' });
        var frame = E('iframe', { id: 'previewFrame', title: 'Preview of your website', sandbox: '' });
        frameWrap.appendChild(frame);
        [['Desktop', '100%'], ['Phone', '390px']].forEach(function (x, i) { dev.appendChild(E('button', { type: 'button', 'aria-pressed': i === 0, text: x[0], onclick: function (e) { frameWrap.style.width = x[1]; Array.prototype.forEach.call(dev.children, function (b) { b.setAttribute('aria-pressed', 'false'); }); e.target.setAttribute('aria-pressed', 'true'); } })); });
        right.appendChild(E('h2', { text: 'Live preview' })); right.appendChild(dev); right.appendChild(frameWrap);
        right.appendChild(E('p', { class: 'hint', text: 'The preview updates a moment after you stop typing. Only you can see it until you publish.' }));

        p.appendChild(E('div', { class: 'split' }, left, right));
        p.appendChild(E('div', { class: 'savebar' }, btn('Save now', saveSite, 'navy'), E('span', { id: 'savestatus', class: 'hint', text: s._new ? 'Not saved yet' : 'All changes saved' }), E('span', { style: 'flex:1' }),
            btn('Go to publish', function () { saveNowIfDirty().then(function () { S.tab = 'billing'; render(); }); }, 'ghost')));
        if (s._new) { markDirty(); } else refreshPreview();
    }
    function colorInput(obj, key, fallback) {
        var c = E('input', { type: 'color' }); c.value = /^#[0-9a-fA-F]{6}$/.test(obj[key] || '') ? obj[key] : fallback;
        c.addEventListener('input', function () { obj[key] = c.value; markDirty(); });
        return c;
    }
    function drawPayments(host) {
        var list = S.site.payments;
        host.textContent = '';
        list.forEach(function (item, i) {
            var opts = S.cfg.payments.map(function (x) { return [x.id, x.label]; });
            var meta = function () { return S.cfg.payments.filter(function (x) { return x.id === item.type; })[0] || {}; };
            var handle = E('input', { type: 'text', maxlength: 80, value: item.handle || '' });
            function sync() { var m = meta(); handle.disabled = !m.needsHandle; handle.placeholder = m.needsHandle ? m.hint : 'No username needed'; if (!m.needsHandle) { item.handle = ''; handle.value = ''; } }
            handle.addEventListener('input', function () { item.handle = handle.value; markDirty(); });
            var sel = select(item, 'type', opts, function () { sync(); markDirty(); });
            sync();
            host.appendChild(E('div', { class: 'rep' }, E('div', { class: 'row' }, field('App', sel), field('Username or contact', handle)), E('div', { class: 'acts' }, btn('Remove', function () { list.splice(i, 1); drawPayments(host); markDirty(); }, 'small danger'))));
        });
        if (list.length < 10) host.appendChild(btn('Add a payment option', function () {
            var used = list.map(function (x) { return x.type; });
            var next = S.cfg.payments.filter(function (x) { return used.indexOf(x.id) < 0; })[0];
            if (!next) return;
            list.push({ type: next.id, handle: '' }); drawPayments(host); markDirty();
        }, 'small ghost'));
    }
    function drawHours(host) {
        var s = S.site; host.textContent = '';
        if (!s.hours.length) {
            host.appendChild(btn('Set up my hours', function () {
                s.hours = DAYS.map(function (d, i) { return i < 5 ? { day: d, closed: false, start: '08:00', end: '17:00' } : i === 5 ? { day: d, closed: false, start: '09:00', end: '14:00' } : { day: d, closed: true }; });
                drawHours(host); markDirty();
            }, 'small ghost')); return;
        }
        s.hours.forEach(function (h) {
            var st = E('input', { type: 'time', value: h.start || '08:00' }), en = E('input', { type: 'time', value: h.end || '17:00' });
            st.addEventListener('input', function () { h.start = st.value; markDirty(); }); en.addEventListener('input', function () { h.end = en.value; markDirty(); });
            var cl = E('input', { type: 'checkbox' }); cl.checked = !!h.closed;
            cl.addEventListener('change', function () { h.closed = cl.checked; if (!h.closed && !h.start) { h.start = st.value; h.end = en.value; } st.disabled = en.disabled = cl.checked; markDirty(); });
            st.disabled = en.disabled = !!h.closed;
            if (!h.closed) { h.start = h.start || '08:00'; h.end = h.end || '17:00'; }
            host.appendChild(E('div', { class: 'row', style: 'align-items:center;margin-bottom:6px' }, E('b', { text: h.day }), st, en, E('label', { class: 'check', style: 'margin:0' }, cl, E('span', { text: 'Closed' }))));
        });
        host.appendChild(btn('Clear hours', function () { s.hours = []; drawHours(host); markDirty(); }, 'small ghost'));
    }

    // ---------- Customers ----------
    function panelCustomers(p) {
        var c = card('Your customers', 'Only you can see this list. People who book with you are added automatically.');
        var summary = E('p', { class: 'hint' }), tableHost = E('div'), msg = E('div', { role: 'alert' });
        var q = E('input', { type: 'search', placeholder: 'Search by name or email' });
        var timer; q.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(load, 300); });
        function load() {
            api('/api/contacts?q=' + encodeURIComponent(q.value)).then(function (r) {
                summary.textContent = r.total + ' customers, ' + r.subscribed + ' can receive your emails.';
                tableHost.textContent = '';
                if (!r.data.length) { tableHost.appendChild(E('p', { class: 'hint', text: 'No customers yet. Add some below or import a list.' })); return; }
                var t = E('table', { style: 'width:100%;border-collapse:collapse;font-size:.9rem' });
                t.appendChild(E('tr', {}, ['Name', 'Email', 'Phone', 'Added from', 'Emails', ''].map(function (h) { return E('th', { style: 'text-align:left;padding:6px;border-bottom:1px solid var(--line)', text: h }); })));
                r.data.forEach(function (x) {
                    t.appendChild(E('tr', {}, [x.name || '-', x.email, x.phone || '-', x.source, x.unsubscribed ? 'Unsubscribed' : 'OK'].map(function (v) { return E('td', { style: 'padding:6px;border-bottom:1px solid var(--line)', text: v }); }),
                        E('td', { style: 'padding:6px;border-bottom:1px solid var(--line)' }, btn('Delete', function () { if (confirm('Delete ' + x.email + '?')) api('/api/contacts/' + x.id, { method: 'DELETE' }).then(load).catch(function (e) { notice(e.message, 'err', msg); }); }, 'small danger'))));
                });
                tableHost.appendChild(E('div', { style: 'overflow:auto' }, t));
            }).catch(function (e) { notice(e.message, 'err', msg); });
        }
        c.appendChild(summary); c.appendChild(q); c.appendChild(E('div', { style: 'margin-top:10px' }, tableHost));
        c.appendChild(E('p', { style: 'margin-top:10px' }, btn('Download my list (CSV)', function () { download('/api/contacts/export', 'my-customers.csv'); }, 'small ghost')));
        p.appendChild(c);

        var add = card('Add a customer'); var f = { name: '', email: '', phone: '', ok: false };
        add.appendChild(E('div', { class: 'row' }, field('Name', input(f, 'name', { max: 100 })), field('Email', input(f, 'email', { type: 'email', max: 254 })), field('Phone (optional)', input(f, 'phone', { type: 'tel', max: 30 }))));
        add.appendChild(check(f, 'ok', 'This person is my customer and gave me their email.'));
        var m2 = E('div', { role: 'alert' }); add.appendChild(m2);
        add.appendChild(btn('Add customer', function () {
            api('/api/contacts', { method: 'POST', body: { name: f.name, email: f.email, phone: f.phone, confirmed: f.ok } }).then(function (r) { notice(r.message, 'ok', m2); load(); }).catch(function (e) { notice(e.message, 'err', m2); });
        }, 'navy'));
        p.appendChild(add);

        var imp = card('Import a list', 'Upload a CSV file with columns named name, email and phone. Anyone who already unsubscribed stays unsubscribed.');
        var fi = E('input', { type: 'file', accept: '.csv,text/csv' }), ok = { v: false }, m3 = E('div', { role: 'alert' });
        imp.appendChild(fi); imp.appendChild(check(ok, 'v', 'These are my customers and I have a relationship with each of them.'));
        imp.appendChild(m3);
        imp.appendChild(btn('Import', function () {
            var file = fi.files[0]; if (!file) return notice('Choose a CSV file first.', 'err', m3);
            if (file.size > 1024 * 1024) return notice('That file is too large.', 'err', m3);
            file.text().then(function (txt) {
                var rows = parseCsv(txt); if (rows.length < 2) throw new Error('The file looks empty.');
                var head = rows[0].map(function (h) { return h.trim().toLowerCase(); }); var ie = head.indexOf('email'), inn = head.indexOf('name'), ip = head.indexOf('phone');
                if (ie < 0) throw new Error('The first row must have a column named email.');
                var list = rows.slice(1).map(function (r) { return { email: r[ie] || '', name: inn >= 0 ? r[inn] || '' : '', phone: ip >= 0 ? r[ip] || '' : '' }; });
                return api('/api/contacts/import', { method: 'POST', body: { contacts: list, confirmed: ok.v } });
            }).then(function (r) { notice('Added ' + r.added + '. Already on your list: ' + r.alreadyOnList + '. Skipped invalid: ' + r.invalid + '.', 'ok', m3); load(); }).catch(function (e) { notice(e.message, 'err', m3); });
        }, 'navy'));
        p.appendChild(imp);
        load();
    }
    function parseCsv(text) {
        var rows = [], row = [], cell = '', q = false;
        for (var i = 0; i < text.length; i++) {
            var ch = text[i];
            if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
            else if (ch === '"') q = true;
            else if (ch === ',') { row.push(cell); cell = ''; }
            else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
            else cell += ch;
        }
        if (cell || row.length) { row.push(cell); rows.push(row); }
        return rows.filter(function (r) { return r.some(function (c) { return c.trim(); }); });
    }

    // ---------- Email ----------
    function panelEmail(p) {
        var host = E('div'); p.appendChild(host);
        Promise.all([api('/api/campaigns/settings'), api('/api/campaigns/templates'), api('/api/campaigns')]).then(function (r) {
            var settings = r[0].data; S.templates = r[1].data; var list = r[2].data;
            host.appendChild(emailSettingsCard(settings));
            host.appendChild(composeCard(settings));
            host.appendChild(historyCard(list));
        }).catch(function (e) { notice(e.message, 'err', host); });
    }
    function emailSettingsCard(st) {
        var c = card('Email setup', 'The law requires a real mailing address in every marketing email. Customers also get an unsubscribe link automatically.');
        var f = { mailingAddress: st.mailingAddress, replyTo: st.replyTo }, m = E('div', { role: 'alert' });
        if (!st.emailReady) c.appendChild(E('div', { class: 'msg info', text: 'Email sending is not switched on yet by Book Auto Clean. You can still write and preview emails.' }));
        if (st.problem) c.appendChild(E('div', { class: 'msg info', text: st.problem }));
        c.appendChild(E('div', { class: 'row' }, field('Business mailing address', input(f, 'mailingAddress', { max: 200, ph: '123 Main St, Hays, KS 67601' })), field('Replies go to (optional)', input(f, 'replyTo', { type: 'email', max: 254, ph: S.user.email }))));
        c.appendChild(m);
        c.appendChild(btn('Save', function () { api('/api/campaigns/settings', { method: 'PUT', body: f }).then(function () { notice('Saved.', 'ok', m); }).catch(function (e) { notice(e.message, 'err', m); }); }, 'navy'));
        c.appendChild(E('p', { class: 'hint', text: 'Each business can send up to ' + st.monthlyLimit + ' emails a month, and up to 500 customers per email.' }));
        return c;
    }
    function composeCard() {
        var c = card('Write an email', 'Pick a template, change anything you like, then preview, send yourself a test, and send.');
        var d = { id: null, template: S.templates[0].id, name: '', subject: '', body: '', buttonLabel: '', buttonUrl: '', extraLinks: [] };
        var m = E('div', { role: 'alert' });
        var tpl = select(d, 'template', S.templates.map(function (t) { return [t.id, t.name]; }), function () { apply(); });
        var inputsHost = E('div');
        function apply() {
            var t = S.templates.filter(function (x) { return x.id === d.template; })[0];
            d.subject = t.subject; d.body = t.body; d.buttonLabel = t.buttonLabel; if (!d.name) d.name = t.name; draw();
        }
        function draw() {
            inputsHost.textContent = '';
            inputsHost.appendChild(field('Email name (only you see this)', input(d, 'name', { max: 80 })));
            inputsHost.appendChild(field('Subject line', input(d, 'subject', { max: 150 }), 'You can use {{firstName}} and {{businessName}}.'));
            inputsHost.appendChild(field('Message', area(d, 'body', { max: 3000, rows: 9 }), 'Replace anything in [brackets]. Leave a blank line between paragraphs.'));
            inputsHost.appendChild(E('div', { class: 'row' }, field('Button text', input(d, 'buttonLabel', { max: 30 })), field('Button link (https://)', input(d, 'buttonUrl', { type: 'url', max: 300, ph: 'https://' }), 'Every link is tracked so you can see who clicked.')));
            var lh = E('div'); inputsHost.appendChild(E('h3', { text: 'Extra links (optional)' })); inputsHost.appendChild(lh);
            repeater(lh, d.extraLinks, [{ key: 'label', label: 'Link name', max: 40 }, { key: 'url', label: 'Address (https://)', max: 300, type: 'url' }], function () { return { label: '', url: '' }; }, 3, 'Add a link', function () {});
        }
        c.appendChild(field('Template', tpl)); c.appendChild(inputsHost); apply();
        var prevHost = E('div');
        function body() { return { name: d.name, template: d.template, subject: d.subject, body: d.body, buttonLabel: d.buttonLabel, buttonUrl: d.buttonUrl, extraLinks: d.extraLinks.filter(function (l) { return l.label || l.url; }) }; }
        function saveDraft() {
            return api(d.id ? '/api/campaigns/' + d.id : '/api/campaigns', { method: d.id ? 'PUT' : 'POST', body: body() }).then(function (r) { d.id = r.data._id || r.data.id; return d.id; });
        }
        c.appendChild(m);
        c.appendChild(E('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:10px' },
            btn('Preview', function () {
                saveDraft().then(function (id) { return api('/api/campaigns/' + id + '/preview', { text: true }); }).then(function (html) {
                    prevHost.textContent = ''; prevHost.appendChild(E('iframe', { sandbox: '', srcdoc: html, title: 'Email preview', style: 'width:100%;height:520px;border:1px solid var(--line);border-radius:10px;margin-top:12px' })); notice('', null, m);
                }).catch(function (e) { notice(e.message, 'err', m); });
            }, 'ghost'),
            btn('Send me a test', function () {
                saveDraft().then(function (id) { return api('/api/campaigns/' + id + '/test', { method: 'POST' }); }).then(function (r) { notice(r.message, 'ok', m); }).catch(function (e) { notice(e.message, 'err', m); });
            }, 'ghost'),
            btn('Send to my customers', function () {
                if (!confirm('Send this email to all your customers who have not unsubscribed? This cannot be undone.')) return;
                saveDraft().then(function (id) { return api('/api/campaigns/' + id + '/send', { method: 'POST' }); }).then(function (r) { notice(r.message + '. Track results in the list below.', 'ok', m); d.id = null; setTimeout(function () { renderPanel(); }, 2500); }).catch(function (e) { notice(e.message, 'err', m); });
            }, 'navy')));
        c.appendChild(prevHost);
        return c;
    }
    function historyCard(list) {
        var c = card('Sent emails and results');
        if (!list.length) { c.appendChild(E('p', { class: 'hint', text: 'Nothing sent yet.' })); return c; }
        list.forEach(function (x) {
            var detail = E('div');
            var row = E('div', { class: 'rep' }, E('b', { text: x.name }), E('div', { class: 'hint', text: x.status + (x.sentAt ? ' on ' + dateStr(x.sentAt) : '') + '. Sent: ' + x.sentCount + ' of ' + x.recipientCount + (x.failedCount ? ', failed: ' + x.failedCount : '') + '. Clicks: ' + x.clicks + ' (' + x.uniqueClicks + ' people).' }), detail);
            if (x.status !== 'draft') row.appendChild(btn('See link clicks', function () {
                api('/api/campaigns/' + x._id).then(function (r) { detail.textContent = ''; r.links.forEach(function (l) { detail.appendChild(E('p', { class: 'hint', text: l.label + ': ' + l.clicks + ' clicks, ' + l.uniqueClicks + ' people. ' + l.url })); }); }).catch(function (e) { notice(e.message, 'err', detail); });
            }, 'small ghost'));
            c.appendChild(row);
        });
        return c;
    }

    // ---------- Tracking links ----------
    function panelLinks(p) {
        var c = card('Tracking links', 'Make a short link for your Instagram bio, a flyer or a QR code, and see how many people click it.');
        var f = { name: '', url: '' }, m = E('div', { role: 'alert' }), host = E('div');
        c.appendChild(E('div', { class: 'row' }, field('Name', input(f, 'name', { max: 60, ph: 'Instagram bio' })), field('Where it goes', input(f, 'url', { type: 'url', max: 300, ph: 'https://' }))));
        c.appendChild(m);
        c.appendChild(btn('Create link', function () { api('/api/links', { method: 'POST', body: f }).then(function () { f.name = ''; f.url = ''; renderPanel(); }).catch(function (e) { notice(e.message, 'err', m); }); }, 'navy'));
        p.appendChild(c);
        var list = card('Your links'); list.appendChild(host); p.appendChild(list);
        api('/api/links').then(function (r) {
            if (!r.data.length) host.appendChild(E('p', { class: 'hint', text: 'No links yet.' }));
            r.data.forEach(function (l) {
                var short = E('input', { type: 'text', readonly: true, value: l.shortUrl });
                host.appendChild(E('div', { class: 'rep' }, E('b', { text: l.name }), E('div', { class: 'hint', text: 'Goes to ' + l.url }), short,
                    E('div', { class: 'hint', text: l.clicks + ' total clicks, ' + l.clicksLast30Days + ' in the last 30 days.' }),
                    E('div', { class: 'acts' }, btn('Copy', function () { short.select(); try { navigator.clipboard.writeText(l.shortUrl); } catch (e) { document.execCommand('copy'); } }, 'small ghost'),
                        btn('Delete', function () { if (confirm('Delete this link? Anything using it will stop working.')) api('/api/links/' + l.id, { method: 'DELETE' }).then(renderPanel); }, 'small danger'))));
            });
        }).catch(function (e) { notice(e.message, 'err', host); });
    }

    // ---------- Billing and publish ----------
    function panelBilling(p) {
        var b = S.billing;
        if (!b) { p.appendChild(card('Billing', 'Billing could not be loaded. Please refresh.')); return; }
        var m = E('div', { role: 'alert' });
        if (!b.paymentsConfigured) p.appendChild(E('div', { class: 'msg info', text: 'Payments are not switched on yet. You can build everything now and pay when they are.' }));

        p.appendChild(listingCard(b, m));
        var tName = { essential: 'Essential', pro: 'Pro', luxury: 'Luxury' }[b.builderTemplate] || 'Essential';
        var w = card('Your Book Auto Clean website: ' + tName + ' template', 'Build it free. Pay once to publish. It stays live while your listing is active.');
        var site = S.site;
        if (!b.builderPaid) {
            var upgrade = b.builderPaidCents > 0;
            w.appendChild(E('p', {}, E('span', { class: 'pill todo', text: upgrade ? 'Upgrade needed' : 'Not unlocked' })));
            w.appendChild(E('p', { class: 'hint', text: upgrade ? 'You already paid ' + money(b.builderPaidCents) + '. The ' + tName + ' template costs ' + money(b.builderPrices[b.builderTemplate]) + ', so you pay the ' + money(b.builderDueCents) + ' difference.' : 'The ' + tName + ' template is a one-time ' + money(b.builderDueCents) + '. Switch template in the builder to change the price.' }));
            w.appendChild(btn((upgrade ? 'Pay the difference: ' : 'Unlock publishing: ') + money(b.builderDueCents), function () { saveNowIfDirty().then(function () { go('/api/billing/builder-checkout', m); }); }, 'navy'));
        } else {
            var ack = { terms: !!site.termsAcceptedAt };
            w.appendChild(E('p', {}, E('span', { class: 'pill ' + (site.published ? 'done' : 'todo'), text: site.published ? 'Published' : 'Ready to publish' })));
            if (site.published && b.siteSlug) {
                var live = BAC.BASE + '/s/' + b.siteSlug;
                w.appendChild(E('p', {}, 'Your website: ', E('a', { href: live, target: '_blank', rel: 'noopener', text: live })));
                if (!b.listingActive) w.appendChild(E('p', { class: 'hint', text: 'It will show to visitors once your listing is active and approved.' }));
            }
            if (!site.published) {
                w.appendChild(E('p', { class: 'hint', text: 'Before you publish, please confirm:' }));
                w.appendChild(check(ack, 'terms', 'Everything on my page is accurate. The payment accounts are mine. Any testimonials are real, from real customers. I will follow the laws that apply to my business.'));
                w.appendChild(btn('Publish my website', function () {
                    if (!ack.terms) return notice('Please tick the box to confirm.', 'err', m);
                    saveNowIfDirty().then(function () { return api('/api/sites/me/publish', { method: 'POST', body: { published: true, acceptTerms: true } }); }).then(function (r) { site.published = true; site.termsAcceptedAt = new Date(); return refreshBilling(); }).then(function () { render(); notice('Your website is published.', 'ok'); }).catch(function (e) { notice(e.message, 'err', m); });
                }, 'navy'));
            } else {
                w.appendChild(btn('Unpublish', function () { api('/api/sites/me/publish', { method: 'POST', body: { published: false } }).then(function () { site.published = false; return refreshBilling(); }).then(render).catch(function (e) { notice(e.message, 'err', m); }); }, 'ghost'));
            }
        }
        p.appendChild(w); p.appendChild(m);
    }
    function listingCard(b, m) {
        var price = money(b.listingPriceCents);
        var l = card('Your listing: ' + price + ' a month', 'Charged at the start of each month. Stripe emails a receipt for every payment.');
        function act(path, body, okText) {
            return api(path, { method: 'POST', body: body }).then(function () { return refreshBilling(); }).then(function () { render(); notice(okText, 'ok'); }).catch(function (e) { notice(e.message, 'err', m); });
        }
        if (b.comped) { l.appendChild(E('p', {}, E('span', { class: 'pill done', text: 'Free listing' }))); return l; }
        if (!b.listingActive) {
            l.appendChild(E('p', {}, E('span', { class: 'pill todo', text: b.subscriptionStatus === 'past_due' ? 'Payment problem' : b.subscriptionStatus === 'canceled' ? 'Cancelled' : 'Not started' })));
            if (S.det.status !== 'approved') l.appendChild(E('p', { class: 'hint', text: 'Your listing status is "' + S.det.status + '". You appear in search once it is approved and your listing is active.' }));
            if (b.subscriptionStatus === 'past_due') l.appendChild(E('p', { class: 'hint', text: 'Your last payment did not go through. Update your card below and Stripe will retry.' }));
            l.appendChild(btn((b.subscriptionStatus === 'canceled' ? 'Restart my listing: ' : 'Start my listing: ') + price + '/month', function () { go('/api/billing/listing-checkout', m); }, 'navy'));
            if (b.subscriptionStatus === 'past_due') l.appendChild(btn('Update my card', function () { go('/api/billing/portal', m); }, 'ghost'));
            return l;
        }
        var row = E('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;align-items:center' });
        if (b.paused) {
            l.appendChild(E('p', {}, E('span', { class: 'pill todo', text: 'Paused until ' + dateStr(b.pauseResumesAt) })));
            l.appendChild(E('p', { class: 'hint', text: 'Your listing is hidden and you are not being charged. Billing restarts on ' + dateStr(b.pauseResumesAt) + ' and your listing comes back.' }));
            row.appendChild(btn('Resume now (charged ' + price + ' today)', function () { if (confirm('Resume now? You will be charged ' + price + ' today and billing restarts on today\'s date each month.')) act('/api/billing/resume', undefined, 'Your listing is live again.'); }, 'navy'));
            row.appendChild(btn('Cancel subscription', function () { if (confirm('Cancel your subscription? Your listing stays hidden.')) act('/api/billing/cancel', undefined, 'Your subscription is cancelled.'); }, 'danger'));
        } else if (b.cancelAtPeriodEnd) {
            l.appendChild(E('p', {}, E('span', { class: 'pill todo', text: 'Ends ' + dateStr(b.currentPeriodEnd) })));
            l.appendChild(E('p', { class: 'hint', text: 'Your listing stays live until ' + dateStr(b.currentPeriodEnd) + ', the end of the month you paid for. You will not be charged again.' }));
            row.appendChild(btn('Keep my listing', function () { act('/api/billing/undo-cancel', undefined, 'Great, your listing will keep renewing.'); }, 'navy'));
        } else if (b.pauseScheduled) {
            l.appendChild(E('p', {}, E('span', { class: 'pill done', text: 'Pause scheduled' })));
            l.appendChild(E('p', { class: 'hint', text: 'Your listing stays live until ' + dateStr(b.pauseStartsAt) + ', the end of the month you paid for. It is hidden from then until ' + dateStr(b.pauseResumesAt) + ', with no charges. Billing restarts on ' + dateStr(b.pauseResumesAt) + '.' }));
            row.appendChild(btn('Cancel the pause', function () { act('/api/billing/resume', undefined, 'Pause removed. Your listing keeps renewing.'); }, 'navy'));
            row.appendChild(btn('Cancel subscription instead', function () { if (confirm('Cancel at the end of this month instead?')) act('/api/billing/cancel', undefined, 'Your subscription will end on ' + dateStr(b.pauseStartsAt) + '.'); }, 'danger'));
        } else {
            l.appendChild(E('p', {}, E('span', { class: 'pill done', text: 'Active' })));
            if (b.currentPeriodEnd) l.appendChild(E('p', { class: 'hint', text: 'Next charge of ' + price + ' on ' + dateStr(b.currentPeriodEnd) + '.' }));
            var months = { v: '2' }, opts = []; for (var i = 1; i <= b.maxPauseMonths; i++) opts.push([String(i), i + (i === 1 ? ' month' : ' months')]);
            if (months.v > b.maxPauseMonths) months.v = String(b.maxPauseMonths);
            l.appendChild(E('h3', { text: 'Going away?' }));
            l.appendChild(E('p', { class: 'hint', text: 'Pause for up to ' + b.maxPauseMonths + ' months. Months are paid at the start, so the month you are in stays live and is not refunded. The pause begins when it ends' + (b.currentPeriodEnd ? ' (' + dateStr(b.currentPeriodEnd) + ')' : '') + ' and you are not charged while paused.' }));
            row.appendChild(select(months, 'v', opts));
            row.lastChild.style.maxWidth = '160px';
            row.appendChild(btn('Pause my listing', function () { if (confirm('Pause for ' + months.v + ' month(s) after your current paid month ends?')) act('/api/billing/pause', { months: Number(months.v) }, 'Pause scheduled.'); }, 'ghost'));
            row.appendChild(btn('Cancel subscription', function () { if (confirm('Cancel at the end of the month you have paid for? Your listing stays live until then.')) act('/api/billing/cancel', undefined, 'Your subscription will end at the end of this month.'); }, 'danger'));
        }
        l.appendChild(row);
        l.appendChild(E('p', { style: 'margin-top:14px' }, btn('Update card, email or download receipts', function () { go('/api/billing/portal', m); }, 'small ghost')));
        return l;
    }
    function go(path, m) {
        api(path, { method: 'POST' }).then(function (r) { location.href = r.url; }).catch(function (e) { notice(e.message, 'err', m); });
    }

    // ---------- start ----------
    var qs = new URLSearchParams(location.search), back = qs.get('billing');
    loadAll().then(function () {
        if (!back) return;
        S.tab = 'billing'; render();
        if (back === 'cancelled') return notice('No payment was taken.', 'info');
        notice('Thank you. Confirming your payment...', 'info');
        var tries = 0; (function poll() {
            refreshBilling().then(function () {
                var done = back === 'builder-success' ? S.billing && S.billing.builderPaid : S.billing && S.billing.listingActive;
                if (done) { notice('Payment received. A receipt is on its way to ' + S.user.email + '.', 'ok'); render(); } else if (++tries < 8) setTimeout(poll, 2000); else notice('Your payment is still processing. Refresh in a minute.', 'info');
            });
        })();
        history.replaceState(null, '', 'dashboard.html');
    }).catch(function (e) { notice(e.message, 'err'); });
})();
