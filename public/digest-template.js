import { listingAddress, listingFacts, listingPrice, listingReference } from './listing-format.js';
import { statusPresentation } from './source-status.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function digestTemplate(name, rows, frequency = 'daily', asOf = Date.now()) {
  const cadence = frequency === 'twice-weekly' ? 'Twice-weekly digest' : 'Daily digest';
  const search = name.trim() || 'Montclair listings';
  const count = rows.length + (rows.length === 1 ? ' new match' : ' new matches');
  const subject = 'New Montclair matches for ' + search;
  const textRows = rows.map(row => {
    const facts = [listingAddress(row), listingPrice(row.price, row.intent, row.priceKind), listingFacts(row),
      listingReference(row), statusPresentation(row.sources, asOf).label].filter(Boolean).join(' · ');
    return [facts, ...row.sources.filter(source => source.url)
      .map(source => source.name + ' — ' + source.url)].join('\n');
  }).join('\n\n');
  const htmlRows = rows.map(row => {
    const facts = [listingFacts(row), listingReference(row), statusPresentation(row.sources, asOf).label].filter(Boolean).join(' · ');
    const links = row.sources.filter(source => /^https:\/\//i.test(source.url)).map(source =>
      '<a style="color:#17627f" href="' + escape(source.url) + '">' + escape(source.name) + '</a>').join(' · ');
    return `<div class="email-template-listing" style="border-top:1px solid #cddfe8;padding:12px 0">
      <p class="email-template-address" style="margin:0;font-size:17px;font-weight:700">${escape(listingAddress(row))}</p>
      <p style="margin:2px 0">${escape(listingPrice(row.price, row.intent, row.priceKind))}</p>
      ${facts ? `<p class="email-template-secondary" style="margin:2px 0;color:#516777;font-size:14px">${escape(facts)}</p>` : ''}
      ${links ? `<p style="margin:5px 0;font-size:14px">${links}</p>` : ''}
    </div>`;
  }).join('');
  const footer = 'Manage this digest in your Montclair Property Finder search settings.';
  return {
    subject,
    text: [cadence + ' · ' + count, textRows || 'No listings match this search.', footer].join('\n\n'),
    html: `<div class="email-template" style="max-width:560px;margin:0 auto;font:15px/1.5 system-ui,sans-serif;color:#24394b">
      <div class="email-template-heading" style="background:#def1f9;padding:16px 20px;border-radius:8px 8px 0 0">
        <p style="margin:0;color:#2a526a;font-size:14px">${cadence} · ${count}</p>
        <h2 style="margin:3px 0 0;font-size:23px;color:#193f56">${escape(search)}</h2>
      </div>
      <div class="email-template-content" style="padding:12px 20px 14px;border:1px solid #cddfe8;border-top:0;border-radius:0 0 8px 8px">
        ${htmlRows || '<p>No listings match this search.</p>'}
        <p class="email-template-secondary" style="margin:8px 0 0;color:#516777;font-size:13px">${footer}</p>
      </div>
    </div>`
  };
}
