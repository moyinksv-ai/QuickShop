'use strict';

const fs = require('fs');
const path = require('path');

const SITE_ORIGIN = (function () {
  try {
    const parsed = new URL(process.env.PUBLIC_SITE_URL || 'https://quickshopper.vercel.app');
    return parsed.protocol === 'https:' ? parsed.origin : 'https://quickshopper.vercel.app';
  } catch (_) {
    return 'https://quickshopper.vercel.app';
  }
})();
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidSlug(value) {
  const reserved = [
    'api', 'market', 'search', 'admin', 'r', 'store', 'login', 'signup',
    'account', 'settings', 'dashboard', 'referral', 'activate', 'auth',
    'terms', 'privacy', 'support', 'help', 'about', 'contact', 'pricing',
    'verify', 'reset', 'forgotpassword'
  ];
  return typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 60 &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) &&
    reserved.indexOf(value) === -1 &&
    /^[a-z0-9]+$/.test(value);
}

function isCrawler(userAgent) {
  return /facebookexternalhit|facebot|whatsapp|twitterbot|telegrambot|slackbot|discordbot|linkedinbot|pinterest|skypeuripreview|googlebot|bingbot|applebot|embedly|quora link preview/i
    .test(String(userAgent || ''));
}

function safeImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch (_) {
    return null;
  }
}

function readShell() {
  return fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
}

function withCatalogBodyClass(html) {
  const withClass = html.replace(/<body\b([^>]*)>/i, function (match, attributes) {
    if (/\bclass\s*=/.test(attributes)) {
      return '<body' + attributes.replace(/\bclass=(["'])(.*?)\1/i, function (_, quote, value) {
        const classes = value.split(/\s+/).filter(Boolean);
        if (classes.indexOf('qs-cat-early') === -1) classes.push('qs-cat-early');
        return 'class=' + quote + classes.join(' ') + quote;
      }) + '>';
    }
    return '<body' + attributes + ' class="qs-cat-early">';
  });
  // An already-installed older service worker may have stale app-shell scripts.
  // Query-version the clean-route bootstrap so the first clean-link visit loads
  // the new path-aware loader instead of a cached pre-feature qs-init.js.
  return withClass.replace(
    /<script src=(["'])qs-init\.js\1><\/script>/i,
    '<script src="qs-init.js?qs-clean=2.1.17"></script>'
  );
}

function renderMetadata(shell, metadata) {
  let html = withCatalogBodyClass(shell);
  const title = escapeHtml(metadata.title);
  const description = escapeHtml(metadata.description);
  const canonical = escapeHtml(metadata.canonical);
  const image = escapeHtml(metadata.image);
  html = html.replace(/<title>[\s\S]*?<\/title>/i, '<title>' + title + '</title>');
  html = html.replace(
    /<meta\b(?=[^>]*\bname=["']description["'])[^>]*>/i,
    '<meta name="description" content="' + description + '" />'
  );

  const tags = [
    '<link rel="canonical" href="' + canonical + '" />',
    '<meta name="robots" content="index, follow" />',
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="' + title + '" />',
    '<meta property="og:title" content="' + title + '" />',
    '<meta property="og:description" content="' + description + '" />',
    '<meta property="og:url" content="' + canonical + '" />',
    '<meta property="og:image" content="' + image + '" />',
    '<meta property="og:image:alt" content="' + title + '" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    '<meta name="twitter:title" content="' + title + '" />',
    '<meta name="twitter:description" content="' + description + '" />',
    '<meta name="twitter:image" content="' + image + '" />'
  ].join('\n  ');
  return html.replace(/<\/head>/i, tags + '\n</head>');
}

async function supabaseGet(resource, params) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('Public metadata lookup is not configured');
  }
  const url = new URL(SUPABASE_URL + '/rest/v1/' + resource);
  Object.keys(params).forEach(function (key) { url.searchParams.set(key, params[key]); });
  const response = await fetch(url.href, {
    method: 'GET',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
      Accept: 'application/json'
    }
  });
  if (!response.ok) throw new Error('Public metadata lookup failed: ' + response.status);
  return response.json();
}

async function getPublicStore(slug) {
  const profiles = await supabaseGet('public_catalog_profiles', {
    select: 'id,business_name,name,tagline,is_active,is_founder,subscription_expires,avatar_url,public_slug',
    public_slug: 'eq.' + slug,
    limit: '1'
  });
  if (!Array.isArray(profiles) || !profiles.length) return null;
  const profile = profiles[0];
  if (profile.is_active !== true) return null;

  const expiry = profile.subscription_expires ? Date.parse(profile.subscription_expires) : NaN;
  const expired = profile.is_founder !== true && Number.isFinite(expiry) && expiry < Date.now();
  const eligibleForProducts = !expired;

  // Keep the vendor's public identity and branding in social previews after
  // expiry, but never use a product image or query product rows for an
  // ineligible vendor. The storefront itself remains entitlement-gated.
  let image = safeImageUrl(profile.avatar_url);
  if (eligibleForProducts && !image) {
    const products = await supabaseGet('public_catalog_products', {
      select: 'image_url,image_url2',
      user_id: 'eq.' + profile.id,
      qty: 'gt.0',
      or: '(image_url.not.is.null,image_url2.not.is.null)',
      limit: '5'
    });
    if (Array.isArray(products)) {
      for (const product of products) {
        image = safeImageUrl(product.image_url) || safeImageUrl(product.image_url2);
        if (image) break;
      }
    }
  }

  const name = String(profile.business_name || profile.name || 'Store').trim().slice(0, 200) || 'Store';
  const tagline = String(profile.tagline || '').trim().slice(0, 120);
  const description = expired
    ? (tagline ? tagline + ' · Store on QuickShop.' : name + ' on QuickShop.')
    : (tagline
      ? tagline + ' · Shop ' + name + ' directly.'
      : 'Browse ' + name + '\'s products and order directly via WhatsApp.');
  return {
    title: name,
    description: description.slice(0, 180),
    image: image || SITE_ORIGIN + '/pwa-512.png'
  };
}

module.exports = async function publicStoreHandler(req, res) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.status(405).send('Method not allowed');
    return;
  }

  const rawSlug = Array.isArray(req.query && req.query.qs_store_slug)
    ? req.query.qs_store_slug[0]
    : req.query && req.query.qs_store_slug;
  const slug = typeof rawSlug === 'string' ? rawSlug : '';

  if (!isValidSlug(slug)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).send('Store not found');
    return;
  }

  let shell;
  try {
    shell = readShell();
  } catch (error) {
    console.error('[PublicStore] Could not read app shell:', error && error.message);
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).send('QuickShop is temporarily unavailable.');
    return;
  }

  const crawler = isCrawler(req.headers && req.headers['user-agent']);
  if (!crawler) {
    // Browser navigations avoid an extra Supabase request. catalog.js performs
    // the existing authoritative storefront bootstrap after the shell loads.
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).send(withCatalogBodyClass(shell));
    return;
  }

  try {
    const store = await getPublicStore(slug);
    if (!store) {
      res.setHeader('Cache-Control', 'public, s-maxage=60');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.status(404).send(withCatalogBodyClass(shell));
      return;
    }

    const canonical = SITE_ORIGIN + '/' + encodeURIComponent(slug);
    const html = renderMetadata(shell, {
      title: store.title,
      description: store.description,
      image: store.image,
      canonical: canonical
    });
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    res.setHeader('Vary', 'User-Agent');
    res.status(200).send(html);
  } catch (error) {
    console.error('[PublicStore] Metadata lookup failed:', error && error.message);
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).send('QuickShop is temporarily unavailable.');
  }
};

module.exports._test = {
  escapeHtml: escapeHtml,
  isValidSlug: isValidSlug,
  isCrawler: isCrawler,
  safeImageUrl: safeImageUrl,
  withCatalogBodyClass: withCatalogBodyClass,
  renderMetadata: renderMetadata,
  getPublicStore: getPublicStore
};
