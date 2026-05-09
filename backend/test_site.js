// Unit test for collectFromHtml logic — no network needed
// node test_site.js

// Inline the helpers to avoid module import issues in test
const cheerio = require('cheerio');

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

const HARD_REJECT = [
  /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2|woff|ttf|eot|otf)$/i,
  /example\.(com|org|net)$/i,
  /wixpress\.com$/i, /squarespace\.com$/i,
  /amazonaws\.com$/i, /w3\.org$/i,
];

const CONTACT_LOCALS = [
  'contact','info','hello','hi','enquir','inquir','support','mail','office',
  'admin','team','sales','booking','reserv','connect','reach','help','service',
];

const CONTACT_AID_RE = /CONTACT.*EMAIL|EMAIL.*CONTACT|CONTACT_INFO_EMAIL/i;

const COPYRIGHT_NEAR = [
  'project authors','font software','open font license','sil ofl',
  'apache license','mit license','copyright 20','this font',
];
