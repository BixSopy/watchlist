/* Pages d'accueil par langue (/fr, /en… = dist-site/<code>.html) : le HTML brut, lu SANS JavaScript
   (ce que voit d'abord Googlebot), doit être identique à ce que js/00-i18n.js affiche ensuite.
   Contexte : Search Console (couverture du 30/11/2026) — 10 adresses de langue servaient le même HTML
   français avec canonical « / » → doublons, hreflang inopérants, « Détectée, actuellement non indexée ». */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist-site');
const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => fs.existsSync(p));
const LANGS = ['fr', 'ar', 'bn', 'en', 'es', 'hi', 'pt', 'ru', 'ur', 'zh'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.txt': 'text/plain', '.xml': 'application/xml' };
let browser, server, base;

before(async () => {
  if (!CHROME) throw new Error('Chrome introuvable : définis CHROME_PATH');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-static.mjs')], { stdio: 'pipe' });
  /* serveur statique façon Vercel : cleanUrls (/fr → fr.html), le fichier passe avant tout réécriture */
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/') p = '/index.html';
    let f = path.join(OUT, p);
    if (!path.extname(f) && fs.existsSync(f + '.html')) f += '.html';
    if (!f.startsWith(OUT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => { await browser?.close(); await new Promise(r => server?.close(r)); });

/* Extrait ce qui est traduit : textes data-i18n, attributs data-i18n-attr, liens légaux, en-tête */
const snapshot = () => ({
  html: { lang: document.documentElement.lang, dir: document.documentElement.getAttribute('dir') || 'ltr' },
  title: document.title,
  desc: document.querySelector('meta[name="description"]').content,
  ogDesc: document.querySelector('meta[property="og:description"]').content,
  ogTitle: document.querySelector('meta[property="og:title"]').content,
  ogLocale: document.querySelector('meta[property="og:locale"]').content,
  canonical: document.querySelector('link[rel="canonical"]').href,
  texts: [...document.querySelectorAll('[data-i18n]')].map(e => [e.getAttribute('data-i18n'), e.textContent]),
  attrs: [...document.querySelectorAll('[data-i18n-attr]')].map(e => e.getAttribute('data-i18n-attr').split(';').map(s => {
    const i = s.indexOf(':'); const n = s.slice(0, i).trim(); return [n, e.getAttribute(n)];
  })),
  legal: [...document.querySelectorAll('a[data-legal]')].map(a => a.getAttribute('href')),
});

async function load(lang, js, keys = []) {
  const ctx = await browser.newContext({ javaScriptEnabled: js, locale: 'en-US', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const res = await page.goto(base + '/' + lang, { waitUntil: js ? 'networkidle' : 'load' });
  assert.equal(res.status(), 200, '/' + lang);
  if (js) await page.waitForTimeout(800);
  const snap = await page.evaluate(snapshot);
  if (js) snap.tmap = await page.evaluate(ks => Object.fromEntries(ks.map(k => [k, t(k)])), keys);
  await ctx.close();
  return snap;
}

for (const lang of LANGS) {
  test('/' + lang + ' : HTML brut (sans JavaScript) = affichage final (avec JavaScript)', async () => {
    const raw = await load(lang, false), live = await load(lang, true, raw.texts.map(x => x[0]));
    assert.equal(raw.html.lang, lang);
    assert.equal(raw.html.dir, ['ar', 'ur'].includes(lang) ? 'rtl' : 'ltr');
    /* /fr = copie de « / » (français par défaut) : se déclare telle quelle ; les autres langues : leur propre adresse */
    assert.equal(raw.canonical, 'https://cinepisode.com/' + (lang === 'fr' ? '' : lang), 'canonical');
    for (const k of ['html', 'title', 'desc', 'ogDesc', 'ogTitle', 'ogLocale', 'canonical', 'legal']) assert.deepEqual(raw[k], live[k], k);
    /* data-i18n-attr : le DOM vivant peut contenir des éléments en plus ou en moins (app) → comparaison par valeurs, pas par rang */
    const liveAttrs = live.attrs.map(x => JSON.stringify(x)), adiff = [];
    for (const x of raw.attrs) { const k = JSON.stringify(x), i = liveAttrs.indexOf(k); if (i < 0) adiff.push(k); else liveAttrs.splice(i, 1); }
    assert.deepEqual(adiff, [], 'attributs data-i18n-attr différents entre HTML brut et rendu JS');
    /* textes : chaque texte du HTML brut = t(clé) de js/00-i18n.js dans la même langue (le JS peut ensuite
       remplacer certains nœuds dynamiques : « Chargement… », requête tapée, formulaire — hors du périmètre) */
    const diff = raw.texts.filter(([k, v]) => live.tmap[k] !== v).map(([k, v]) => k + ' : « ' + v + ' » ≠ « ' + live.tmap[k] + ' »');
    assert.deepEqual(diff, [], 'textes data-i18n différents entre HTML brut et rendu JS');
  });
}

test('chaque langue a son propre titre et sa description ; canonical distinct sauf /fr = « / » (plus de doublon déclaré)', async () => {
  const seen = { title: new Set(), desc: new Set(), canonical: new Set() };
  for (const lang of LANGS) {
    const raw = await load(lang, false);
    seen.title.add(raw.title); seen.desc.add(raw.desc); seen.canonical.add(raw.canonical);
  }
  assert.equal(seen.canonical.size, LANGS.length, 'un canonical par langue ; celui de /fr est « / » (copie du français par défaut)');
  assert.ok(seen.canonical.has('https://cinepisode.com/'));
  assert.equal(seen.title.size, LANGS.length);
  assert.equal(seen.desc.size, LANGS.length);
});

test('hreflang : chaque page de langue liste les mêmes alternates que le sitemap, x-default = « / »', () => {
  const sitemap = fs.readFileSync(path.join(OUT, 'sitemap.xml'), 'utf8');
  const loc = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]));
  for (const lang of LANGS) {
    const html = fs.readFileSync(path.join(OUT, lang + '.html'), 'utf8');
    const alts = Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(m => [m[1], m[2]]));
    assert.deepEqual(Object.keys(alts).sort(), [...LANGS, 'x-default'].sort(), lang);
    assert.equal(alts['x-default'], 'https://cinepisode.com/');
    assert.equal(alts[lang], 'https://cinepisode.com/' + (lang === 'fr' ? '' : lang), 'se référence elle-même (fr = « / »)');
    assert.ok(loc.has(alts[lang]), lang + ' présente au sitemap');
    assert.ok(lang === 'fr' ? !loc.has('https://cinepisode.com/fr') : true, '/fr (copie de « / ») hors sitemap');
  }
  /* « / » reste la page x-default, canonical « / » */
  const root = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
  assert.match(root, /<link rel="canonical" href="https:\/\/cinepisode\.com\/">/);
});

/* ---------- guides publics : HTML statique lisible sans JavaScript ---------- */
const GUIDES = [['/alternative-tv-time', '/en/tv-time-alternative'], ['/importer-tv-time', '/en/import-tv-time'],
  ['/importer-netflix-prime-crunchyroll', '/en/import-netflix-prime-crunchyroll'], ['/importer-letterboxd-trakt', '/en/import-letterboxd-trakt'],
  ['/suivi-series-films-anime', '/en/tv-show-movie-anime-tracker']];
for (const [fr, en] of GUIDES) {
  test('guide ' + fr + ' / ' + en + ' : 200, texte sans JavaScript, canonical propre, hreflang réciproque, lien d\'inscription', async () => {
    const pages = {};
    for (const [lang, p] of [['fr', fr], ['en', en]]) {
      const ctx = await browser.newContext({ javaScriptEnabled: false, locale: 'en-US' });
      const page = await ctx.newPage();
      const res = await page.goto(base + p);
      assert.equal(res.status(), 200, p);
      pages[lang] = await page.evaluate(() => ({
        lang: document.documentElement.lang, h1: document.querySelector('h1').textContent.trim(), title: document.title,
        desc: document.querySelector('meta[name="description"]').content, canonical: document.querySelector('link[rel="canonical"]').href,
        alts: Object.fromEntries([...document.querySelectorAll('link[rel="alternate"][hreflang]')].map(l => [l.hreflang, l.href])),
        signup: [...document.querySelectorAll('a.btn')].map(a => a.getAttribute('href')), text: document.body.innerText.length,
        emptyHeadings: [...document.querySelectorAll('h1,h2,h3')].filter(h => !h.textContent.trim()).length,
      }));
      await ctx.close();
    }
    assert.equal(pages.fr.lang, 'fr'); assert.equal(pages.en.lang, 'en');
    assert.equal(pages.fr.canonical, 'https://cinepisode.com' + fr);
    assert.equal(pages.en.canonical, 'https://cinepisode.com' + en);
    for (const l of ['fr', 'en']) {
      assert.deepEqual(pages[l].alts, { fr: 'https://cinepisode.com' + fr, en: 'https://cinepisode.com' + en, 'x-default': 'https://cinepisode.com' + fr }, l + ' : hreflang');
      assert.ok(pages[l].text > 1200, l + ' : texte visible sans JavaScript');
      assert.ok(pages[l].title.length >= 35 && pages[l].title.length <= 70, l + ' : titre ' + pages[l].title.length + ' car.');
      assert.ok(pages[l].desc.length >= 100 && pages[l].desc.length <= 160, l + ' : description ' + pages[l].desc.length + ' car.');
      assert.ok(pages[l].signup.length >= 2 && pages[l].signup.every(h => h === (l === 'fr' ? '/#lp-join' : '/en#lp-join')), l + ' : liens d\'inscription ' + pages[l].signup);
      assert.equal(pages[l].emptyHeadings, 0, l + ' : aucun titre vide');
    }
    assert.notEqual(pages.fr.h1, pages.en.h1);
  });
}
