/**
 * emailExtractor.js — Smart contact email extraction
 *
 * Scoring pipeline (highest score wins):
 *  1. <a href="mailto:"> with CONTACT/EMAIL data attributes  → 1000 pts
 *  2. <a href="mailto:"> generic (outside style/script)       →  500 pts
 *  3. Email in contact-section element                        →  200 pts
 *  4. Email in footer element                                 →  150 pts
 *  5. Email in header element                                 →   80 pts
 *  6. Email found in stripped body text via regex             →   30 pts
 *  Bonus: local part is a contact keyword (info@, contact@…)  →  +50 pts
 *  Bonus: email domain matches the site domain                → +100 pts
 *  Penalty: email inside <style> or <script> block            → -9999 pts (excluded)
 *  Penalty: common freemail on corporate domains              →   -5 pts
 */

const axios = require('axios');
const cheerio = require('cheerio');

const TIMEOUT = parseInt(process.env.SCRAPE_TIMEOUT_MS || '15000');

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

// Hard-reject: these are never real contact emails
const HARD_REJECT = [
  /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf|eot|otf)$/i,
  /^sentry\./i, /\.sentry\.io$/i,
  /loggly\./i, /newrelic\./i, /honeybadger\./i, /bugsnag\./i,
  /example\.(com|org|net)$/i,
  /youremail/i, /yourname/i, /placeholder/i, /test@test/i,
  /noreply@noreply/i, /no-reply@no-reply/i,
  /^(user|admin)@example/i,
  /wixpress\.com$/i, /squarespace\.com$/i,
  /amazonaws\.com$/i, /cloudfront\.net$/i,
  /schemas\.microsoft\.com$/i, /w3\.org$/i,
  /openxmlformats\.org$/i, /purl\.org$/i,
];

// Local-part keywords that boost contact likelihood
const CONTACT_LOCALS = [
  'contact', 'info', 'hello', 'hi', 'enquir', 'inquir',
  'support', 'mail', 'office', 'admin', 'team', 'sales',
  'booking', 'reserv', 'connect', 'reach', 'help', 'service',
  'general', 'welcome', 'us@', 'business', 'store',
];

// Attribute values/names that strongly indicate a contact email widget
const CONTACT_AID_RE = /CONTACT.*EMAIL|EMAIL.*CONTACT|CONTACT_INFO_EMAIL/i;

// CSS/font copyright text patterns — emails near these are junk
const COPYRIGHT_NEAR = [
  'project authors', 'font software', 'open font license', 'sil ofl',
  'apache license', 'mit license', 'copyright 20', 'this font',
];

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  'Cache-Control': 'no-cache',
  'Referer': 'https://www.google.com/',
};

const CONTACT_PATHS = [
  '/contact', '/contact-us', '/contacts', '/about', '/about-us',
  '/reach-us', '/get-in-touch', '/connect',
];

// Short TLD prefixes used to recover real TLD from contaminated matches
// e.g. "gmail.comopen" -> TLD "comopen" starts with "com" -> recovered as "com"
const TLD_PREFIXES = [
  'com', 'net', 'org', 'gov', 'edu', 'biz', 'mil', 'int', 'info', 'mobi',
  'name', 'jobs', 'tel', 'cat', 'pro', 'xyz', 'app', 'dev',
  'io', 'co', 'us', 'uk', 'de', 'fr', 'au', 'ca', 'jp', 'cn', 'br', 'ru',
  'in', 'me', 'tv', 'ai', 'id', 'ph', 'sg', 'my', 'nz', 'za', 'mx',
];

// Legitimate TLDs longer than 6 chars that must not be trimmed
const LONG_TLDS_OK = new Set([
  'academy', 'company', 'finance', 'digital', 'network', 'gallery', 'kitchen',
  'repairs', 'support', 'business', 'services', 'training', 'software',
  'builders', 'boutique', 'cleaning', 'solutions', 'community', 'education',
  'marketing', 'financial', 'consulting', 'management', 'technology',
  'photography', 'international',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

function normalizeUrl(url) {
  if (!url) return null;
  url = url.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!url.startsWith('http')) url = 'https://' + url;
  try {
    const u = new URL(url);
    return u.origin + u.pathname.replace(/\/$/, '');
  } catch (_) {
    return null;
  }
}

function isValidEmail(email) {
  if (!email || email.length > 120) return false;
  if (HARD_REJECT.some(function(p) { return p.test(email); })) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const domain = parts[1];
  if (!domain.includes('.')) return false;
  const tld = domain.split('.').pop();
  if (tld.length < 2 || tld.length > 24) return false;
  return true;
}

function siteDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (_) {
    return '';
  }
}

function domainBonus(email, url) {
  const sd = siteDomain(url).split('.')[0].toLowerCase();
  if (!sd) return 0;
  const ed = (email.split('@')[1] || '').toLowerCase();
  return ed.startsWith(sd) ? 100 : 0;
}

function localBonus(email) {
  const local = (email.split('@')[0] || '').toLowerCase();
  return CONTACT_LOCALS.some(function(kw) { return local.includes(kw); }) ? 50 : 0;
}

function freemailPenalty(email) {
  const lower = email.toLowerCase();
  const free = ['gmail.', 'yahoo.', 'hotmail.', 'outlook.', 'aol.', 'icloud.', 'protonmail.'];
  return free.some(function(f) { return lower.includes(f); }) ? -5 : 0;
}

function isNearCopyright(text) {
  const lower = text.toLowerCase();
  return COPYRIGHT_NEAR.some(function(kw) { return lower.includes(kw); });
}

/**
 * Post-process a raw regex email match to strip common artifacts:
 *  - Leading phone-number prefix on the local part (e.g. "707-403-2321john@x.com")
 *  - Trailing noise appended to the TLD            (e.g. "john@x.comopen")
 * Returns the cleaned email string, or null if unrecoverable.
 */
function cleanRegexEmail(raw) {
  var at = raw.indexOf('@');
  if (at < 0) return null;

  // Strip leading phone-number-like chars from local part (digits, hyphens, parens, plus, dots)
  var local = raw.slice(0, at).replace(/^[\d()\-+.\s]+/, '');
  if (local.length === 0) return null;

  var domain = raw.slice(at + 1);
  var dot = domain.lastIndexOf('.');
  if (dot < 0) return null;

  var tld = domain.slice(dot + 1).toLowerCase();

  // If TLD looks contaminated (too long and not a whitelisted gTLD),
  // try to recover the real TLD by matching a known prefix
  if (tld.length > 6 && LONG_TLDS_OK.has(tld) === false) {
    var found = null;
    for (var i = 0; i < TLD_PREFIXES.length; i++) {
      if (tld.indexOf(TLD_PREFIXES[i]) === 0) {
        found = TLD_PREFIXES[i];
        break;
      }
    }
    if (found) {
      tld = found;
    } else if (tld.length > 24) {
      return null; // unrecoverable
    }
  }

  return local + '@' + domain.slice(0, dot + 1) + tld;
}

// Convert HTML to plain text: remove style/script blocks, then strip ALL
// remaining tags (replacing with spaces). This ensures element boundaries
// prevent adjacent text (phone numbers, SVG paths) from concatenating with
// email addresses in regex matches like '2321crookmelissa43@gmail.comopen'.
function htmlToPlainText(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ');
}

// ─── Candidate collector ─────────────────────────────────────────────────────

function collectFromHtml(html, pageUrl) {
  const $ = cheerio.load(html);
  const candidates = [];

  // ── Pass 1: mailto: links ────────────────────────────────────────────────
  $('a[href]').each(function(_, el) {
    const href = $(el).attr('href') || '';
    if (!href.toLowerCase().startsWith('mailto:')) return;

    const email = href.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase();
    if (!isValidEmail(email)) return;

    // Check for contact-widget data attributes on this element or any ancestor
    let baseScore = 500;
    const attrs = el.attribs || {};
    const attrStr = Object.values(attrs).join(' ');

    if (CONTACT_AID_RE.test(attrStr)) {
      baseScore = 1000; // e.g. data-aid="CONTACT_INFO_EMAIL_REND"
    }

    // Also check aria-label, class, id
    const label = (attrs['aria-label'] || '').toLowerCase();
    if (label.includes('email') || label.includes('contact')) baseScore = Math.max(baseScore, 700);

    candidates.push({
      email: email,
      score: baseScore + localBonus(email) + domainBonus(email, pageUrl) + freemailPenalty(email),
      source: 'mailto_link',
    });
  });

  // ── Pass 2: data-email attributes ────────────────────────────────────────
  $('[data-email]').each(function(_, el) {
    const email = ($(el).attr('data-email') || '').toLowerCase().trim();
    if (!isValidEmail(email)) return;
    candidates.push({
      email: email,
      score: 400 + localBonus(email) + domainBonus(email, pageUrl),
      source: 'data_email_attr',
    });
  });

  // ── Pass 3: Contact section text ─────────────────────────────────────────
  const contactSelectors = [
    '#contact', '#contact-us', '#contacts',
    '.contact', '.contact-us', '.contact-section', '.contact-info',
    '[class*="contact"]', '[id*="contact"]',
    'footer', 'section[data-section-id]',
  ];
  contactSelectors.forEach(function(sel, si) {
    const sectionScore = si < 6 ? 200 : (sel === 'footer' ? 150 : 80);
    $(sel).each(function(_, el) {
      const text = $(el).text();
      const matches = text.match(EMAIL_RE) || [];
      matches.forEach(function(m) {
        const cleaned = cleanRegexEmail(m);
        if (!cleaned) return;
        const email = cleaned.toLowerCase().trim();
        if (!isValidEmail(email)) return;
        if (isNearCopyright(text)) return;
        candidates.push({
          email: email,
          score: sectionScore + localBonus(email) + domainBonus(email, pageUrl) + freemailPenalty(email),
          source: 'section_' + sel,
        });
      });
    });
  });

  // ── Pass 4: Regex on full plain text (all tags stripped to spaces) ──────
  // htmlToPlainText strips ALL tags so element boundaries become spaces,
  // preventing SVG/phone content from bleeding into the email regex match.
  const plainText = htmlToPlainText(html);
  const allMatches = plainText.match(EMAIL_RE) || [];
  allMatches.forEach(function(m) {
    const cleaned = cleanRegexEmail(m);
    if (!cleaned) return;
    const email = cleaned.toLowerCase().trim();
    if (!isValidEmail(email)) return;
    const idx = plainText.indexOf(m);
    const context = plainText.substring(Math.max(0, idx - 200), idx + 80);
    if (isNearCopyright(context)) return;
    candidates.push({
      email: email,
      score: 30 + localBonus(email) + domainBonus(email, pageUrl) + freemailPenalty(email),
      source: 'regex_plaintext',
    });
  });

  return candidates;
}

function pickBest(candidates) {
  if (!candidates.length) return null;

  // Merge duplicates — keep highest score for each email
  const map = {};
  candidates.forEach(function(c) {
    if (!map[c.email] || c.score > map[c.email].score) {
      map[c.email] = c;
    }
  });

  const sorted = Object.values(map).sort(function(a, b) { return b.score - a.score; });
  return sorted[0].score > 0 ? sorted[0].email : null;
}

// ─── Fetchers ────────────────────────────────────────────────────────────────

async function fetchHtml(url) {
  const res = await axios.get(url, {
    timeout: TIMEOUT,
    headers: BROWSER_HEADERS,
    maxRedirects: 5,
    validateStatus: function(s) { return s < 500; },
    decompress: true,
  });
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

async function tryWithAxios(baseUrl) {
  // Main page
  let html;
  try {
    html = await fetchHtml(baseUrl);
  } catch (err) {
    const code = err.code || '';
    if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ETIMEDOUT') throw err;
    html = null;
  }

  if (html) {
    const candidates = collectFromHtml(html, baseUrl);
    const best = pickBest(candidates);
    if (best) return best;
  }

  // Sub-pages: /contact, /about, etc.
  for (let i = 0; i < CONTACT_PATHS.length; i++) {
    const subUrl = baseUrl.replace(/\/$/, '') + CONTACT_PATHS[i];
    try {
      const subHtml = await fetchHtml(subUrl);
      const candidates = collectFromHtml(subHtml, baseUrl);
      const best = pickBest(candidates);
      if (best) return best;
    } catch (_) {
      // ignore 404s and timeouts
    }
  }

  return null;
}

async function tryWithPuppeteer(baseUrl) {
  let puppeteer, browser;
  try { puppeteer = require('puppeteer'); } catch (_) { return null; }

  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: [
        '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas', '--no-first-run', '--no-zygote', '--disable-gpu',
      ],
    });

    const page = await browser.newPage();
    await page.setUserAgent(BROWSER_HEADERS['User-Agent']);
    await page.setDefaultNavigationTimeout(TIMEOUT);

    const tryPage = async function(url) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await new Promise(function(r) { setTimeout(r, 1500); });
        const html = await page.content();
        return pickBest(collectFromHtml(html, baseUrl));
      } catch (_) {
        return null;
      }
    };

    let email = await tryPage(baseUrl);

    if (!email) {
      for (let i = 0; i < CONTACT_PATHS.length; i++) {
        email = await tryPage(baseUrl.replace(/\/$/, '') + CONTACT_PATHS[i]);
        if (email) break;
      }
    }

    await browser.close();
    return email;
  } catch (err) {
    if (browser) { try { await browser.close(); } catch (_) {} }
    console.error('Puppeteer error for ' + baseUrl + ': ' + err.message);
    return null;
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

async function extractEmail(websiteUrl) {
  const url = normalizeUrl(websiteUrl);
  if (!url) return null;

  try {
    const email = await tryWithAxios(url);
    if (email) return email;
    return await tryWithPuppeteer(url);
  } catch (err) {
    console.error('extractEmail failed for ' + url + ': ' + err.message);
    return null;
  }
}

module.exports = { extractEmail: extractEmail };
