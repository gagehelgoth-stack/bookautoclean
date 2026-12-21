// Builds one personalised marketing email. All text is escaped; links must be https.
const { esc, safeHttps } = require('./siteRenderer');

const firstName = c => (String((c && c.name) || '').trim().split(/\s+/)[0]) || 'there';
const merge = (text, vars) => String(text || '').replace(/\{\{\s*(firstName|businessName)\s*\}\}/g, (_, k) => vars[k]);

/**
 * @param {object} p { campaign, detailer, contact, trackUrl(index)->string, unsubscribeUrl }
 */
function renderCampaignEmail({ campaign, detailer, contact, trackUrl, unsubscribeUrl, brandColor }) {
    const vars = { firstName: firstName(contact), businessName: detailer.businessName };
    const subject = merge(campaign.subject, vars).replace(/[\r\n]+/g, ' ').trim();
    const body = merge(campaign.body, vars);
    const color = /^#[0-9a-fA-F]{6}$/.test(brandColor || '') ? brandColor : '#0B2D63';
    const address = (detailer.emailSettings && detailer.emailSettings.mailingAddress) || '';

    const paras = body.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
    const htmlParas = paras.map(p => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#1b2a41">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

    const button = campaign.buttonLabel && safeHttps(campaign.buttonUrl)
        ? `<p style="margin:24px 0"><a href="${esc(trackUrl(0))}" style="background:${color};color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 28px;border-radius:8px;display:inline-block">${esc(campaign.buttonLabel)}</a></p>` : '';
    const extras = (campaign.extraLinks || []).map((l, i) => (l && l.label && safeHttps(l.url)
        ? `<a href="${esc(trackUrl(i + 1))}" style="color:${color}">${esc(l.label)}</a>` : '')).filter(Boolean);

    const html = `<!doctype html><html><body style="margin:0;background:#f2f5f9;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${color};color:#ffffff;padding:22px 28px;font-size:20px;font-weight:bold">${esc(detailer.businessName)}</td></tr>
<tr><td style="padding:28px">${htmlParas}${button}${extras.length ? `<p style="margin:8px 0 0;font-size:14px">${extras.join(' &nbsp;|&nbsp; ')}</p>` : ''}</td></tr>
<tr><td style="padding:20px 28px;background:#f7f9fb;font-size:12px;color:#5b6b7e;line-height:1.5">
You are receiving this because you are a customer of ${esc(detailer.businessName)}.<br>${esc(detailer.businessName)}, ${esc(address)}<br>
<a href="${esc(unsubscribeUrl)}" style="color:#5b6b7e">Unsubscribe</a> from emails from ${esc(detailer.businessName)}.<br>Sent through Book Auto Clean.
</td></tr></table></td></tr></table></body></html>`;

    const links = [];
    if (button) links.push(`${campaign.buttonLabel}: ${trackUrl(0)}`);
    (campaign.extraLinks || []).forEach((l, i) => { if (l && l.label && safeHttps(l.url)) links.push(`${l.label}: ${trackUrl(i + 1)}`); });
    const text = `${paras.join('\n\n')}\n\n${links.join('\n')}\n\n--\n${detailer.businessName}, ${address}\nUnsubscribe: ${unsubscribeUrl}`;
    return { subject, html, text };
}

module.exports = { renderCampaignEmail, merge, firstName };
