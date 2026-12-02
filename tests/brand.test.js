'use strict';
/*
 * Identité de l'app centralisée dans brand.config.json : les fichiers générés doivent être à
 * jour, les gabarits d'emails Supabase doivent contenir les bonnes variables, et aucun texte
 * visible ne doit coder en dur l'ancien domaine.
 * Lancer : node --test tests/
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const brand = JSON.parse(read('brand.config.json'));
const LEGAL = ['confidentialite.html', 'conditions.html', 'privacy.html', 'terms.html'];
const jsFiles = () => [...fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f),
  ...fs.readdirSync(path.join(ROOT, 'js/i18n')).map(f => 'js/i18n/' + f)];
const TPL = ['confirmation', 'invite', 'magic_link', 'email_change', 'recovery', 'reauthentication',
  'password_changed_notification', 'email_changed_notification'];

test('les fichiers générés depuis brand.config.json sont à jour', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/build-brand.mjs'), '--check'], { stdio: 'pipe' });
});

test('le nom, le domaine et le contact viennent de brand.config.json', () => {
  const html = read('index.html');
  assert.match(html, new RegExp('<title>(' + brand.name + '( · [^<]+)?|[^<]+ · ' + brand.name + ')</title>'), 'titre : le nom de la marque, avant ou après une accroche');
  assert.match(html, new RegExp('<meta property="og:url" content="' + brand.baseUrl + '/">'));
  const manifest = JSON.parse(read('manifest.json'));
  assert.strictEqual(manifest.name, brand.name);
  assert.strictEqual(manifest.short_name, brand.shortName);
  assert.match(read('js/00-brand.js'), new RegExp('"baseUrl":"' + brand.baseUrl + '"'));
  for (const f of LEGAL) {
    assert.ok(read(f).includes(brand.contactEmail), f + ' : contact');
    assert.ok(read(f).includes(brand.name), f + ' : nom');
  }
  assert.strictEqual(JSON.parse(read('supabase/templates/subjects.json')).smtp.senderEmail, brand.senderEmail);
});

test('aucun texte visible ne code en dur un domaine de déploiement', () => {
  const files = ['index.html', ...LEGAL, 'manifest.json', 'sitemap.xml', ...jsFiles(),
    ...TPL.map(t => 'supabase/templates/' + t + '.html'), 'supabase/templates/subjects.json'];
  for (const f of files) assert.doesNotMatch(read(f), /vercel\.app/, f);
  /* le domaine de production n'apparaît que via la configuration générée */
  for (const f of jsFiles().filter(f => f !== 'js/00-brand.js')) {
    assert.ok(!read(f).includes(new URL(brand.baseUrl).hostname), f);
  }
});

test('les gabarits d\'emails utilisent les variables Supabase attendues', () => {
  const needs = {
    confirmation: ['.TokenHash', '.Token', 'type=email', 'action=signup', '.RedirectTo', '.SiteURL'],
    invite: ['.TokenHash', 'type=invite', '.RedirectTo'],
    magic_link: ['.TokenHash', '.Token', 'type=email', 'action=magiclink'],
    email_change: ['.TokenHash', '.Token', '.NewEmail', 'type=email_change'],
    recovery: ['.TokenHash', '.Token', 'type=recovery', 'action=recovery'],
    reauthentication: ['.Token'],
    password_changed_notification: ['.Email', '.SiteURL'],
    email_changed_notification: ['.OldEmail', '.Email', '.SiteURL'],
  };
  for (const t of TPL) {
    const h = read('supabase/templates/' + t + '.html');
    for (const v of needs[t]) assert.ok(h.includes(v), t + ' : ' + v);
    assert.doesNotMatch(h, /\[\[|\]\]/, t + ' : marqueur [[…]] non remplacé');
    assert.doesNotMatch(h, /<!--(?!\[)/, t + ' : commentaire HTML (supprimé par Supabase)');
    assert.doesNotMatch(h, /<script|<img[^>]+src="http/i, t + ' : pas de script ni d\'image distante');
    assert.doesNotMatch(h, /\{\{\s*\.ConfirmationURL/, t + ' : lien à jeton (token_hash) attendu');
    assert.ok(h.includes(brand.name), t + ' : nom de l\'app');
    /* les liens sont échappés pour html/template (&amp; dans les attributs href) */
    for (const m of h.matchAll(/href="([^"]*token_hash[^"]*)"/g)) assert.doesNotMatch(m[1], /&(?!amp;)/, t);
    /* une version par langue, choisie par user_metadata.lang ({{ .Data }}), français par défaut */
    const others = ['ar', 'bn', 'en', 'es', 'hi', 'pt', 'ru', 'ur', 'zh'];
    assert.ok(h.startsWith('{{ $lang := "" }}{{ with .Data }}{{ $lang = printf "%v" .lang }}{{ end }}{{ if eq $lang "ar" }}'), t + ' : bascule de langue');
    for (const l of [...others, 'fr']) assert.ok(h.includes('<html lang="' + l + '"'), t + ' : version ' + l);
    assert.ok(h.indexOf('<html lang="zh"') < h.indexOf('{{ else }}') && h.indexOf('{{ else }}') < h.indexOf('<html lang="fr"'), t + ' : français en repli');
    if (h.includes('token_hash')) for (const l of [...others, 'fr']) assert.ok(h.includes('&amp;lang=' + l), t + ' : lien qui ouvre l\'app dans la langue de l\'email (' + l + ')');
  }
  const subjects = JSON.parse(read('supabase/templates/subjects.json'));
  for (const t of TPL) {
    assert.ok(subjects[t] && subjects[t].subject.includes(brand.name), t + ' : sujet');
    /* objet bilingue (non conditionnel dans l'interface Supabase), versions par langue fournies */
    assert.ok(subjects[t].subject.includes(subjects[t].byLanguage.fr.replace(' · ' + brand.name, '')), t + ' : objet fr');
    assert.ok(subjects[t].subject.includes(subjects[t].byLanguage.en.replace(' · ' + brand.name, '').replace(' · ' + brand.name, '')), t + ' : objet en');
  }
  assert.strictEqual(subjects.defaultLanguage, 'fr');
  assert.deepStrictEqual([...subjects.languages].sort(), ['ar', 'bn', 'en', 'es', 'fr', 'hi', 'pt', 'ru', 'ur', 'zh']);
  for (const t of TPL) for (const l of subjects.languages) assert.ok(subjects[t].byLanguage[l], t + ' : objet ' + l);
});

test('CSP : Turnstile autorisé, rien d\'autre d\'ouvert ; redirections de domaine inactives par défaut', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const csp = vercel.headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /form-action 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.strictEqual(vercel.headers[0].headers.find(h => h.key === 'Referrer-Policy').value, 'strict-origin');
  assert.deepStrictEqual(vercel.regions, ['fra1']);
  assert.strictEqual(vercel.cleanUrls, true);
  if (!(brand.domains && brand.domains.redirects)) assert.strictEqual(vercel.redirects, undefined);
  const ignore = read('.vercelignore');
  for (const f of LEGAL) assert.doesNotMatch(ignore, new RegExp('^' + f.replace('.', '\\.') + '$', 'm'));
  /* /fr, /en, /zh… servent l'app (langue imposée par l'adresse) */
  assert.deepStrictEqual(vercel.rewrites, [{ source: '/:lang(fr|ar|bn|en|es|hi|pt|ru|ur|zh)', destination: '/' }, { source: '/favicon.ico', destination: '/icons/icon-192.png' }, { source: '/s/:token', destination: '/api/share?t=:token' }, { source: '/cal/:token', destination: '/api/calendar?t=:token' }, { source: '/u/:handle', destination: '/api/invite?h=:handle' }]);
});

test('pages légales : une version par langue, liées entre elles (hreflang) et au bon pied de page', () => {
  const pairs = { privacy: ['confidentialite.html', 'privacy.html'], terms: ['conditions.html', 'terms.html'] };
  for (const [fr, en] of Object.values(pairs)) {
    const hf = read(fr), he = read(en);
    assert.match(hf, /<html lang="fr" dir="ltr">/, fr);
    assert.match(he, /<html lang="en" dir="ltr">/, en);
    for (const h of [hf, he]) {
      assert.ok(h.includes('hreflang="fr" href="' + brand.baseUrl + '/' + fr.replace('.html', '') + '"'), 'hreflang fr');
      assert.ok(h.includes('hreflang="en" href="' + brand.baseUrl + '/' + en.replace('.html', '') + '"'), 'hreflang en');
      assert.ok(h.includes('hreflang="x-default"'), 'x-default');
      assert.match(h, /TMDB/, 'attribution TMDB');
    }
    assert.match(hf, /href="\/confidentialite"/);
    assert.match(he, /href="\/privacy"/);
    assert.match(he, /href="\/terms"/);
    assert.match(he, new RegExp('href="/' + fr.replace('.html', '') + '"[^>]*hreflang="fr"|hreflang="fr"[^>]*href="/' + fr.replace('.html', '') + '"'), en + ' : lien vers la version française');
    assert.match(hf, new RegExp('href="/' + en.replace('.html', '') + '"[^>]*hreflang="en"|hreflang="en"[^>]*href="/' + en.replace('.html', '') + '"'), fr + ' : lien vers la version anglaise');
  }
  const pe = read('privacy.html');
  for (const w of ['GDPR', 'Supabase', 'Vercel', 'Cloudflare', 'legitimate interest']) assert.ok(pe.includes(w), 'privacy.html : ' + w);
  assert.match(read('terms.html'), /LCEN|6-III/);
});

test('accueil : hreflang fr / en / x-default et og:locale', () => {
  const html = read('index.html');
  if (brand.indexable) {
    /* « / » = français (x-default) ; /fr n'est pas une page de langue distincte (copie de « / ») */
    assert.ok(html.includes('<link rel="alternate" hreflang="fr" href="' + brand.baseUrl + '/">'));
    assert.ok(!html.includes(brand.baseUrl + '/fr"'), '/fr absent des hreflang');
    assert.ok(html.includes('<link rel="alternate" hreflang="en" href="' + brand.baseUrl + '/en">'));
    assert.ok(html.includes('<link rel="alternate" hreflang="x-default" href="' + brand.baseUrl + '/">'));
  }
  assert.match(html, /<meta property="og:locale" content="fr_FR">/);
  assert.match(html, /<meta property="og:locale:alternate" content="en_US">/);
  assert.strictEqual(JSON.parse(read('manifest.json')).lang, 'en');
});

test('indexation : pages publiques indexables sur le domaine de production seulement', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const host = new URL(brand.baseUrl).hostname;
  const main = vercel.headers.find(h => h.source === '/(.*)' && !h.missing && !h.has);
  if (!brand.indexable) {
    assert.match(main.headers.find(h => h.key === 'X-Robots-Tag').value, /noindex/);
    assert.match(read('robots.txt'), /Disallow: \/$/m);
    return;
  }
  assert.ok(!main.headers.some(h => h.key === 'X-Robots-Tag'), 'pas de noindex global');
  const other = vercel.headers.find(h => h.missing && h.missing.some(c => c.type === 'host' && c.value === host));
  assert.ok(other, 'noindex sur les autres hôtes (previews, vercel.app)');
  assert.match(other.headers.find(h => h.key === 'X-Robots-Tag').value, /noindex/);
  assert.match(vercel.headers.find(h => h.source === '/api/(.*)' && h.headers.some(k => k.key === 'X-Robots-Tag')).headers[0].value, /noindex/);
  assert.match(read('index.html'), /<meta name="robots" content="index,follow">/);
  assert.match(read('index.html'), new RegExp('<link rel="canonical" href="' + brand.baseUrl + '/">'));
  assert.match(read('robots.txt'), new RegExp('Sitemap: ' + brand.baseUrl + '/sitemap.xml'));
  assert.match(read('robots.txt'), /Disallow: \/api\//);
  const sm = read('sitemap.xml');
  for (const u of ['/', '/en', '/es', '/confidentialite', '/conditions', '/privacy', '/terms']) assert.ok(sm.includes('<loc>' + brand.baseUrl + u + '</loc>'), u);
  assert.ok(!sm.includes('<loc>' + brand.baseUrl + '/fr</loc>'), '/fr (copie de « / ») hors sitemap');
  /* guides publics : une URL par langue (fr, en), reliées par hreflang */
  for (const u of ['/alternative-tv-time', '/en/tv-time-alternative', '/importer-tv-time', '/en/import-tv-time', '/importer-netflix-prime-crunchyroll', '/en/import-netflix-prime-crunchyroll', '/importer-letterboxd-trakt', '/en/import-letterboxd-trakt', '/suivi-series-films-anime', '/en/tv-show-movie-anime-tracker'])
    assert.ok(sm.includes('<loc>' + brand.baseUrl + u + '</loc>'), u);
  /* <lastmod> sur toutes les entrées, dates valides et pas dans le futur */
  const urls = sm.match(/<url>[\s\S]*?<\/url>/g);
  assert.strictEqual(urls.length, 24);
  for (const u of urls) { const m = /<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/.exec(u); assert.ok(m && !isNaN(Date.parse(m[1])), 'lastmod : ' + u.slice(0, 80)); }
  assert.match(sm, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/);
  assert.ok(sm.includes('<xhtml:link rel="alternate" hreflang="en" href="' + brand.baseUrl + '/privacy"/>'));
  const ignore = read('.vercelignore');
  for (const f of ['robots.txt', 'sitemap.xml']) assert.doesNotMatch(ignore, new RegExp('^' + f.replace('.', '\\.') + '$', 'm'));
});

/* DA : la palette vient uniquement de brand.config.json (accent plat > dégradé P3 > secondary).
   Les anciennes teintes bleues ne doivent pas réapparaître en dur dans les feuilles de style ni
   les fonctions serveur ; les rares usages volontaires du secondary (#5cc8ff) sont listés ici. */
test('DA : aucune couleur de marque ni ancien fond (#0a0a0c) recopiés à la main hors liste blanche', () => {
  const brand = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'brand.config.json'), 'utf8'));
  const old = new RegExp([brand.colors.secondary, brand.colors.secondaryHover, '#8adcff', '#3aa8f0', '#3a7bff', '#3b8bff', '92, ?200, ?255', '58, ?123, ?255', '#0a0a0c', '10, ?10, ?12']
    .map(s => s.replace('#', '#')).join('|'), 'i');
  const ALLOWED = { 'js/26-calendar.js': 'couleur de type « film »', 'js/33-friends.js': 'barre secondary du logo dessiné en canvas' };
  const files = ['css/app.css', 'landing/landing.css', 'extension/popup.css', 'extension/options.html', 'api/share.js', 'api/invite.js', 'api/og.mjs', 'api/notifications-digest.js',
    ...fs.readdirSync(path.join(__dirname, '..', 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f)];
  const bad = [];
  for (const f of files) {
    if (ALLOWED[f]) continue;
    fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split('\n').forEach((line, i) => {
      if (line.includes('/*brand:css')) return; /* bloc généré */
      if (old.test(line)) bad.push(f + ':' + (i + 1));
    });
  }
  assert.deepStrictEqual(bad, [], 'Couleur de marque en dur : utiliser var(--accent / --accent2 / --p3-grad) ou brand-tokens.json\n' + bad.join('\n'));
});

/* Contrôles : un seul gabarit de taille (--ctl-h) pour l'en-tête et la barre de filtres, défini en
   dernier dans css/app.css pour l'emporter sur les anciennes règles empilées (demande de Pierre, 07/11). */
test('contrôles : gabarit unique --ctl-h placé en fin de feuille', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'app.css'), 'utf8');
  const at = css.indexOf('CONTRÔLES : gabarit unique');
  assert.ok(at > 0, 'bloc de gabarit présent');
  assert.ok(css.length - at < 30000, 'le bloc reste en toute fin de feuille (il doit battre les règles précédentes)');
  const block = css.slice(at);
  assert.match(block, /--ctl-h:42px/);
  assert.match(block, /max-width:768px\)\{:root\{--ctl-h:44px/);
  for (const sel of ['.hdr .p3-ib', '.hdr .sync-pill', '.stabs .stab', '.ntabs-scroll.seg .ntab', '.nav-right .csel-btn', '.p3-ph-act .srch', '.add-btn', '.cal-seg', '.cal-ics', '.det-filters', '.detected-section .btn', '.sort-sel', '.p3-ib svg', '#searchModal .hbtn', '#searchModal .search-filter-row .csel-btn', '#searchModal .search-footer .add-btn', 'body .btn-primary', 'body .auth-close', 'body .opt-btn', 'body .fiche .fx-th', '#addMbk .fiche{--text'])
    assert.ok(block.includes(sel), sel + ' suit le gabarit');
});

/* Emails et pages légales à la DA : boutons en pastille, carte à 26 px, vrai logo (3 barres en tableau HTML, ni image distante ni lettre),
   boutons et titres des pages légales au gabarit (demande de Pierre, 08/11) */
test('emails et pages légales : pastilles, logo à 3 barres sans image, titres de section au gabarit', () => {
  const brand = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'brand.config.json'), 'utf8'));
  const mail = read('supabase/templates/confirmation.html');
  assert.match(mail, /border-radius:999px/, 'bouton d\'email en pastille');
  assert.doesNotMatch(mail, /border-radius:12px/, 'plus de bouton à angles de 12 px');
  assert.match(mail, /border-radius:26px/, 'carte à 26 px');
  assert.ok(mail.includes('background-color:' + brand.colors.secondary), 'barre du logo en secondary');
  assert.doesNotMatch(mail, /<img /, 'logo sans image distante');
  const app = JSON.parse(read('api/_lib/app-emails.json'));
  assert.doesNotMatch(app.welcome.fr.html, /<img /, 'email de bienvenue : logo sans image');
  const legal = read('privacy.html');
  assert.match(legal, /\.back,\.lang\{[^}]*border-radius:999px/, 'boutons de l\'en-tête légal en pastille');
  assert.match(legal, /h2::before\{[^}]*linear-gradient/, 'repère en dégradé devant les titres de section');
  assert.match(legal, /h2\{[^}]*font-weight:800/, 'titres de section en Inter 800');
});
