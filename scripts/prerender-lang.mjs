/* Pages d'accueil statiques par langue (/fr, /en, /ar…) — appelé par scripts/build-static.mjs.
   Problème corrigé (Search Console, couverture du 30/11/2026) : les 10 adresses de langue du sitemap
   étaient réécrites vers le même index.html (français, canonical « / »), la langue n'étant appliquée
   qu'après exécution du JavaScript. Pour Google : 10 doublons déclarés non canoniques, hreflang
   pointant vers des pages qui se déclarent copies de « / » → « Détectée, actuellement non indexée »
   et « Page en double ».
   Ici, chaque langue reçoit son propre fichier (<code>.html, servi en /<code> grâce à cleanUrls) :
   <html lang dir>, titre, description, Open Graph, canonical autoréférent, et tous les textes
   data-i18n / data-i18n-attr / data-legal déjà traduits dans le HTML brut. js/00-i18n.js refait
   exactement la même chose au chargement (même résultat, vérifié par e2e/seo-lang-pages.test.mjs).
   « / » reste la page x-default : langue choisie côté navigateur (choix enregistré, puis langue du
   navigateur), canonical « / ». */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

export function loadDicts(root) {
  const dir = path.join(root, 'js', 'i18n');
  const dicts = {};
  for (const f of fs.readdirSync(dir).filter(f => /^[a-z]{2}\.js$/.test(f))) {
    const sandbox = {window: {}};
    vm.runInNewContext(fs.readFileSync(path.join(dir, f), 'utf8'), sandbox, {filename: f});
    dicts[f.slice(0, 2)] = sandbox.window.I18N_DICTS[f.slice(0, 2)];
  }
  return dicts;
}

export function loadBrand(root) {
  const sandbox = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js', '00-brand.js'), 'utf8') + ';this.BRAND=BRAND;', sandbox, {filename: '00-brand.js'});
  return sandbox.BRAND;
}

const ISOLATE = new Set(['title', 'name', 'email', 'handle', 'device', 'q', 'kw', 'word']);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escA = s => esc(s).replace(/"/g, '&quot;');

/* html : index.html déjà publié (empreintes comprises). Retourne la page de la langue `lang`. */
export function prerenderLang(html, lang, {dicts, brand, ogImage}) {
  const meta = dicts[lang].$meta || {};
  const FALLBACK = 'en';
  /* même chaîne de repli que t() de js/00-i18n.js : langue > anglais > français */
  const t = (key, vars) => {
    let s = null;
    for (const l of [lang, FALLBACK, 'fr']) {
      const d = dicts[l];
      if (d && Object.prototype.hasOwnProperty.call(d, key)) { s = d[key]; break; }
    }
    if (s == null) throw new Error('[prerender-lang] clé manquante : ' + key + ' (' + lang + ')');
    /* i18nIso de js/00-i18n.js : en droite-à-gauche, un nom latin est isolé (FSI…PDI) pour que la ponctuation voisine ne s'inverse pas */
    const iso = (k, v) => (meta.dir === 'rtl' && ISOLATE.has(k) && v && /[A-Za-z0-9]/.test(v)) ? '\u2068' + v + '\u2069' : v;
    return vars ? String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? iso(k, String(vars[k])) : m)) : String(s);
  };
  const legal = (brand.legal[lang] || brand.legal[brand.defaultLang] || brand.legal.fr);
  const dir = meta.dir === 'rtl' ? 'rtl' : 'ltr';
  /* /fr = copie de « / » (français par défaut) : se déclare telle quelle ; les autres langues : leur propre adresse */
  const url = brand.baseUrl + (lang === brand.defaultLang ? '/' : '/' + lang);
  const must = (re, label) => { if (!re.test(html)) throw new Error('[prerender-lang] repère introuvable dans index.html : ' + label); };

  /* 1. textes et attributs traduits (équivalent statique de applyI18n) */
  let out = html.replace(/(<([a-zA-Z][\w-]*)\b[^>]*?\sdata-i18n="([^"]+)"[^>]*>)([^<]*)(<\/\2>)/g,
    (m, open, tag, key, inner, close) => open + esc(t(key)) + close);
  out = out.replace(/<[a-zA-Z][\w-]*\b[^>]*?\sdata-i18n-attr="([^"]+)"[^>]*>/g, (tagStr, spec) => {
    for (const pair of spec.split(';')) {
      const i = pair.indexOf(':');
      if (i <= 0) continue;
      const name = pair.slice(0, i).trim(), val = escA(t(pair.slice(i + 1).trim()));
      const re = new RegExp('(\\s' + name + '=")[^"]*(")');
      tagStr = re.test(tagStr) ? tagStr.replace(re, (mm, a, z) => a + val + z) : tagStr.replace(/\s*\/?>$/, m2 => ' ' + name + '="' + val + '"' + m2);
    }
    return tagStr;
  });
  out = out.replace(/(<a\b[^>]*?\sdata-legal="(privacy|terms)"[^>]*>)/g, (m, tagStr, kind) => {
    const href = legal[kind];
    return href ? tagStr.replace(/(\shref=")[^"]*(")/, (mm, a, z) => a + href + z) : tagStr;
  });

  /* 2. <html>, titre, description, Open Graph, canonical */
  must(/<html lang="fr">/, '<html lang>');
  out = out.replace('<html lang="fr">', '<html lang="' + lang + '"' + (dir === 'rtl' ? ' dir="rtl"' : '') + '>');
  const setMeta = (re, val, label) => { must(re, label); out = out.replace(re, (m, a, z) => a + escA(val) + z); };
  must(/<title>[^<]*<\/title>/, '<title>');
  out = out.replace(/<title>[^<]*<\/title>/, '<title>' + esc(t('lp.meta.title', {name: brand.name})) + '</title>');
  setMeta(/(<meta name="description" content=")[^"]*(")/, meta.description, 'description');
  setMeta(/(<meta property="og:description" content=")[^"]*(")/, meta.description, 'og:description');
  setMeta(/(<meta property="og:title" content=")[^"]*(")/, brand.name + ' · ' + meta.tagline, 'og:title');
  setMeta(/(<meta property="og:url" content=")[^"]*(")/, url, 'og:url');
  setMeta(/(<meta property="og:locale" content=")[^"]*(")/, meta.og || lang, 'og:locale');
  const img = brand.baseUrl + ogImage.file(lang);
  setMeta(/(<meta property="og:image" content=")[^"]*(")/, img, 'og:image');
  setMeta(/(<meta name="twitter:image" content=")[^"]*(")/, img, 'twitter:image');
  setMeta(/(<meta property="og:image:alt" content=")[^"]*(")/, ogImage.alt(lang), 'og:image:alt');
  setMeta(/(<meta name="twitter:image:alt" content=")[^"]*(")/, ogImage.alt(lang), 'twitter:image:alt');
  /* og:locale:alternate : toutes les autres langues */
  must(/(<meta property="og:locale:alternate" content="[^"]*">\n?)+/, 'og:locale:alternate');
  const langs = Object.keys(dicts).sort((a, b) => (a === brand.defaultLang ? -1 : b === brand.defaultLang ? 1 : a < b ? -1 : 1));
  out = out.replace(/(<meta property="og:locale:alternate" content="[^"]*">\n?)+/,
    langs.filter(l => l !== lang).map(l => '<meta property="og:locale:alternate" content="' + escA((dicts[l].$meta || {}).og || l) + '">').join('\n') + '\n');
  /* données structurées : langue de la page */
  out = out.replace(/(<script type="application\/ld\+json">[^<]*?"inLanguage":")[a-z]{2}(")/, (m, a, z) => a + lang + z);
  must(/<link rel="canonical" href="[^"]*">/, 'canonical');
  out = out.replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="' + escA(url) + '">');
  return out;
}
