// scripts/auto-publish.mjs
// Zero-dependency Node.js 22 script para o blog completo na Cloudflare Pages
// Atualiza posts/index.json (consumido pelo index.html) e sitemap.xml automaticamente.

import fs from 'node:fs';
import path from 'node:path';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
  console.error('Erro: defina o secret GEMINI_API_KEY no GitHub Actions (Settings > Secrets and variables > Actions).');
  process.exit(1);
}

const SITE_NAME = process.env.SITE_NAME || "Notícias do Tênis";
const SITE_URL = (process.env.SITE_URL || "https://noticiasdotenis.shop").replace(/\/+$/, '');
const POSTS_DIR = process.env.POSTS_DIR || "src/content/posts";
const ARTICLE_FORMAT = process.env.ARTICLE_FORMAT || "md";
const DEFAULT_AUTHOR = process.env.DEFAULT_AUTHOR || "Redação Notícias do Tênis";
const PUBLISH_AS_DRAFT = (process.env.PUBLISH_AS_DRAFT || 'true') === 'true';
const MAX_ARTICLES = Math.max(1, Math.min(5, Number(process.env.MAX_ARTICLES || '1') || 1));

const FEEDS = [
  {
    "name": "Google News — Tênis (BR)",
    "url": "https://news.google.com/rss/search?q=t%C3%AAnis+ATP+WTA+OR+Grand+Slam&hl=pt-BR&gl=BR&ceid=BR:pt-419",
    "category": "Circuito"
  },
  {
    "name": "Google News — Tenistas Brasileiros",
    "url": "https://news.google.com/rss/search?q=Jo%C3%A3o+Fonseca+OR+Bia+Haddad+OR+t%C3%AAnis+brasileiro&hl=pt-BR&gl=BR&ceid=BR:pt-419",
    "category": "Brasileiros"
  },
  {
    "name": "Google News — Grand Slams",
    "url": "https://news.google.com/rss/search?q=Australian+Open+OR+Roland+Garros+OR+Wimbledon+OR+US+Open&hl=pt-BR&gl=BR&ceid=BR:pt-419",
    "category": "Grand Slams"
  }
];

const CATEGORIES = ["ATP","WTA","Grand Slams","Brasileiros","Equipamentos"];
const HISTORY_FILE = path.resolve('scripts/published-urls.json');
const INDEX_FILE = path.resolve('posts/index.json');
const SITEMAP_FILE = path.resolve('sitemap.xml');
const ROBOTS_FILE = path.resolve('robots.txt');
const ARTICLES_DIR = path.resolve('artigos');
const CONTACT_EMAIL = 'carmoaloisio@gmail.com';
const AFFILIATE_URL = 'https://nameless-thunder-996a.aloisiodocarmo.workers.dev';

function decodeEntities(str = '') {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeXml(str = '') {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function parseRssItems(xml, sourceName, fallbackCategory) {
  const items = [];
  const matches = xml.match(/<(item|entry)[\s>][\s\S]*?<\/(item|entry)>/gi) || [];
  for (const block of matches) {
    const title = decodeEntities((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const rawLink =
      (block.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] ||
      (block.match(/<link[^>]*href=["']([^"']+)["']/i) || [])[1] ||
      '';
    const link = decodeEntities(rawLink);
    const description = decodeEntities(
      (block.match(/<(description|summary)[^>]*>([\s\S]*?)<\/(description|summary)>/i) || [])[2] || '',
    );
    const pubDate = decodeEntities(
      (block.match(/<(pubDate|updated|published)[^>]*>([\s\S]*?)<\/(pubDate|updated|published)>/i) || [])[2] || '',
    );
    if (title && /^https?:\/\//i.test(link)) {
      items.push({ title, link, description, pubDate, source: sourceName, category: fallbackCategory });
    }
  }
  return items;
}

function slugify(value) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 72);
}

function loadJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(urls) {
  fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(urls.slice(-500), null, 2) + '\n', 'utf8');
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeLinkUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') ? u.toString() : null;
  } catch {
    return null;
  }
}

function safeImageSrc(raw) {
  let s = String(raw || '').trim();
  if (/^\.\/assets\/[a-zA-Z0-9._-]+$/.test(s)) {
    s = '../../' + s.slice(2);
  }
  if (/^\.\.\/\.\.\/assets\/[a-zA-Z0-9._-]+$/.test(s) || /^\/assets\/[a-zA-Z0-9._-]+$/.test(s)) return s;
  return safeLinkUrl(s);
}

function formatPtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
}

function renderInlineMd(text) {
  let out = escapeHtml(text);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const clean = safeLinkUrl(href.replace(/&amp;/g, '&'));
    return clean ? '<a href="' + escapeHtml(clean) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : label;
  });
  return out;
}

function renderMarkdownStatic(md, articleTitle) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let hasInlineImage = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    const imgMatch = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const src = safeImageSrc(imgMatch[2]);
      if (src) {
        hasInlineImage = true;
        const altRaw = imgMatch[1] || articleTitle || 'Imagem do artigo';
        const alt = escapeHtml(altRaw);
        const isInfographic = /infogr[aá]fic|7-golpes|os-7-principais/i.test(altRaw + ' ' + src);
        blocks.push({
          type: 'img',
          html: '<figure class="article-inline-figure' + (isInfographic ? ' infographic' : '') + '"><img src="' + escapeHtml(src) + '" alt="' + alt + '" loading="lazy" onerror="this.parentNode.style.display=\'none\'" />' + (imgMatch[1] ? '<figcaption>' + alt + '</figcaption>' : '') + '</figure>',
        });
      }
      i++;
      continue;
    }
    if (line.startsWith('### ')) { blocks.push({ type: 'h3', html: '<h3>' + renderInlineMd(line.slice(4)) + '</h3>' }); i++; continue; }
    if (line.startsWith('## ')) { blocks.push({ type: 'h2', html: '<h2>' + renderInlineMd(line.slice(3)) + '</h2>' }); i++; continue; }
    if (line.startsWith('# ')) { blocks.push({ type: 'h2', html: '<h2>' + renderInlineMd(line.slice(2)) + '</h2>' }); i++; continue; }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push('<li>' + renderInlineMd(lines[i].trim().replace(/^[-*]\s+/, '')) + '</li>');
        i++;
      }
      blocks.push({ type: 'ul', html: '<ul>' + items.join('') + '</ul>' });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !lines[i].trim().startsWith('#') && !/^[-*]\s+/.test(lines[i].trim()) && !/^!\[([^\]]*)\]\(([^)]+)\)$/.test(lines[i].trim())) {
      para.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'p', html: '<p>' + renderInlineMd(para.join(' ')) + '</p>' });
  }
  if (!hasInlineImage && blocks.length >= 4) {
    const h2Indices = blocks.reduce((acc, b, idx) => (b.type === 'h2' && idx >= 2 ? acc.concat(idx) : acc), []);
    const insertAt = h2Indices.length > 0 ? h2Indices[Math.floor(h2Indices.length / 2)] : Math.floor(blocks.length / 2);
    blocks.splice(insertAt, 0, {
      type: 'img',
      html: '<figure class="article-inline-figure"><img src="../../assets/raquete-saibro.jpg" alt="' + escapeHtml(articleTitle || 'Raquete e bolas de tênis em quadra de saibro') + '" loading="lazy" onerror="this.parentNode.style.display=\'none\'" /><figcaption>Raquete e bolas na linha de base em quadra de saibro · ' + escapeHtml(SITE_NAME) + '</figcaption></figure>',
    });
  }
  return blocks.map((b) => b.html).join('\n');
}

function renderStaticPageShell({ title, description, canonicalUrl, ogType, ogImage, jsonLd, bodyHtml }) {
  const safeSite = escapeHtml(SITE_NAME);
  const safeSiteUrl = escapeHtml(SITE_URL);
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description || 'Cobertura diária de tênis: ATP, WTA, Grand Slams e tenistas brasileiros.');
  const safeCanonical = escapeHtml(canonicalUrl);
  const safeOgImage = escapeHtml(ogImage || (SITE_URL + '/assets/quadra-noite.jpg'));
  const jsonLdScript = jsonLd
    ? '\n  <script type="application/ld+json">' + JSON.stringify(jsonLd).replace(/</g, '\\u003c') + '</script>'
    : '';
  return '<!doctype html>\n' +
    '<html lang="pt-BR">\n<head>\n' +
    '  <meta charset="UTF-8" />\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n' +
    '  <title>' + safeTitle + '</title>\n' +
    '  <meta name="description" content="' + safeDesc + '" />\n' +
    '  <link rel="canonical" href="' + safeCanonical + '" />\n' +
    '  <meta property="og:title" content="' + safeTitle + '" />\n' +
    '  <meta property="og:description" content="' + safeDesc + '" />\n' +
    '  <meta property="og:type" content="' + escapeHtml(ogType || 'article') + '" />\n' +
    '  <meta property="og:url" content="' + safeCanonical + '" />\n' +
    '  <meta property="og:image" content="' + safeOgImage + '" />\n' +
    '  <meta name="twitter:card" content="summary_large_image" />\n' +
    '  <meta name="twitter:title" content="' + safeTitle + '" />\n' +
    '  <meta name="twitter:description" content="' + safeDesc + '" />' + jsonLdScript + '\n' +
    '  <link rel="preconnect" href="https://fonts.googleapis.com" />\n' +
    '  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n' +
    '  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=Plus+Jakarta+Sans:wght@600;700&display=swap" rel="stylesheet" />\n' +
    '  <style>' +
      ':root{--bg:#f4f7f5;--surface:#fff;--ink:#0f172a;--muted:#475569;--line:#dbe4de;--accent:#0e6b38;--accent-hover:#0a522b;--clay:#c2410c;--clay-bright:#ea580c;--ball:#facc15}' +
      '*{box-sizing:border-box}body{margin:0;font-family:"DM Sans",ui-sans-serif,system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--ink);line-height:1.65;-webkit-font-smoothing:antialiased}' +
      'h1,h2,h3,.brand{font-family:"Plus Jakarta Sans",ui-sans-serif,system-ui,sans-serif;letter-spacing:-0.02em}a{color:inherit}' +
      '.container{max-width:1120px;margin:0 auto;padding:0 20px}' +
      'header{position:sticky;top:0;z-index:20;background:linear-gradient(95deg,#0b4f2a 0%,#0e6b38 52%,#1d4ed8 100%);border-bottom:3px solid var(--ball);box-shadow:0 2px 12px rgba(15,23,42,0.12)}' +
      '.header-inner{height:66px;display:flex;align-items:center;justify-content:space-between;gap:16px}' +
      '.brand{font-size:1.15rem;font-weight:700;text-decoration:none;white-space:nowrap;color:#fff;display:inline-flex;align-items:center;gap:8px}' +
      '.brand::before{content:"";width:11px;height:11px;border-radius:50%;background:var(--ball);display:inline-block;box-shadow:0 0 0 2px rgba(255,255,255,0.35)}' +
      '.nav-link{text-decoration:none;color:#0f172a;background:var(--ball);font-size:0.84rem;font-weight:700;padding:7px 14px;border-radius:8px}.nav-link:hover{background:#fde047}' +
      'main{padding:32px 0 64px;min-height:70vh}' +
      '.article-shell{max-width:760px;margin:0 auto;background:var(--surface);border:1px solid var(--line);border-top:4px solid var(--clay-bright);border-radius:16px;padding:32px;box-shadow:0 6px 20px rgba(15,23,42,0.05)}' +
      '.back-btn{display:inline-flex;align-items:center;gap:6px;background:#eff6ff;color:#1d4ed8;text-decoration:none;padding:8px 14px;border-radius:8px;font-size:0.84rem;font-weight:600;margin-bottom:22px}.back-btn:hover{background:#dbeafe}' +
      '.meta{font-size:0.8rem;color:var(--muted);display:flex;flex-wrap:wrap;gap:8px;align-items:center}' +
      '.article-shell h1{font-size:clamp(1.6rem,3vw,2.2rem);line-height:1.22;margin:10px 0 12px;color:#0f172a}' +
      '.article-lead{font-size:1.05rem;color:var(--muted);margin:0 0 24px}' +
      '.article-cover{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;margin:18px 0 22px;display:block;background:#0f172a}' +
      '.article-body{border-top:1px solid var(--line);padding-top:22px;font-size:1rem;color:#1e293b}' +
      '.article-body h2{font-size:1.35rem;margin:28px 0 10px;color:#0b4f2a}' +
      '.article-body h3{font-size:1.12rem;margin:22px 0 8px;color:#9a3412}' +
      '.article-body p{margin:0 0 14px}.article-body ul,.article-body ol{margin:0 0 16px;padding-left:22px}.article-body li{margin-bottom:6px}.article-body a{color:#1d4ed8}' +
      '.article-inline-figure{margin:30px 0;padding:0}.article-inline-figure img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;display:block;background:#0f172a}' +
      '.article-inline-figure.infographic img{width:min(100%,720px);height:auto;aspect-ratio:auto;object-fit:contain;margin:0 auto;background:#fff;border:1px solid #e2e8f0;box-shadow:0 10px 26px rgba(15,23,42,0.08)}' +
      '.article-inline-figure figcaption{margin-top:8px;font-size:0.8rem;color:#64748b;text-align:center}' +
      '.info-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin:20px 0 24px}' +
      '.info-card{background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:16px 18px}.info-card h3{margin:0 0 6px;font-size:0.96rem;color:#1e3a8a}.info-card p{margin:0;font-size:0.88rem;color:var(--muted)}' +
      '.cta-btn{display:inline-flex;align-items:center;gap:8px;background:var(--clay-bright);color:#fff!important;text-decoration:none;padding:10px 18px;border-radius:10px;font-size:0.9rem;font-weight:600}.cta-btn:hover{background:var(--clay)}' +
      '.legal-note{font-size:0.84rem;color:#64748b;margin-top:24px;padding-top:16px;border-top:1px solid var(--line)}' +
      '.official-refs{margin-top:26px;padding:16px 20px;border:1px solid #bfdbfe;border-radius:12px;background:#eff6ff}' +
      '.official-refs strong{display:block;font-size:0.86rem;color:#1e3a8a;margin-bottom:8px}' +
      '.official-refs ul{margin:0;padding-left:18px;font-size:0.86rem;color:var(--muted)}' +
      '.official-refs li{margin-bottom:4px}.official-refs a{color:#1d4ed8;text-decoration:none;font-weight:600}.official-refs a:hover{text-decoration:underline}' +
      '.affiliate-box{margin-top:32px;padding:22px 24px;border:1px solid #bbf7d0;border-radius:12px;background:linear-gradient(135deg,#f0fdf4 0%,#fefce8 100%);display:flex;flex-direction:column;align-items:flex-start;gap:10px}' +
      '.affiliate-kicker{font-size:0.76rem;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#0e6b38}' +
      '.affiliate-box h3{margin:0;font-size:1.08rem;color:var(--ink)}.affiliate-box p{margin:0;font-size:0.92rem;color:#334155;line-height:1.5}' +
      '.affiliate-note{font-size:0.76rem!important;color:#64748b!important}' +
      '.related-section{margin-top:36px;padding-top:26px;border-top:1px solid var(--line)}.related-section h2{margin:0 0 16px;font-size:1.12rem;color:#0b4f2a}' +
      '.related-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}' +
      '.related-card{display:flex;flex-direction:column;justify-content:space-between;gap:10px;padding:16px;border:1px solid #fed7aa;border-top:3px solid var(--clay-bright);border-radius:12px;background:#fff7ed;text-decoration:none;transition:transform 150ms,box-shadow 150ms}' +
      '.related-card:hover{transform:translateY(-1px);box-shadow:0 6px 14px rgba(15,23,42,0.08)}.related-card strong{display:block;font-family:"Plus Jakarta Sans",ui-sans-serif,system-ui,sans-serif;font-size:0.94rem;line-height:1.35;color:var(--ink);margin-top:4px}' +
      '.read-link{font-size:0.82rem;font-weight:700;color:var(--clay)}' +
      'footer{border-top:3px solid var(--ball);background:linear-gradient(100deg,#0b3a22 0%,#0f2e3a 100%);padding:28px 0;font-size:0.84rem;color:#d1fae5}' +
      '.footer-inner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px}.footer-inner strong{color:#fff;font-size:1rem}' +
      '.footer-links{display:flex;flex-wrap:wrap;align-items:center;gap:16px}.footer-links a{text-decoration:none;color:#ecfdf5;font-weight:500}.footer-links a:hover{color:var(--ball);text-decoration:underline}' +
      '.footer-meta{width:100%;padding-top:12px;border-top:1px solid rgba(255,255,255,0.14);font-size:0.78rem;color:#a7f3d0;display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px}' +
      '@media(max-width:720px){.article-shell{padding:22px 18px}}' +
    '</style>\n</head>\n<body>\n' +
    '  <header><div class="container header-inner"><a href="/" class="brand">' + safeSite + '</a><a href="/" class="nav-link">Todas as notícias</a></div></header>\n' +
    '  <main class="container">' + bodyHtml + '</main>\n' +
    '  <footer><div class="container footer-inner"><strong>' + safeSite + '</strong>' +
      '<nav class="footer-links" aria-label="Páginas institucionais">' +
        '<a href="/sobre/">Sobre</a><a href="/contato/">Contato</a><a href="/privacidade/">Política de Privacidade</a><a href="/termos/">Termos de Uso</a>' +
      '</nav>' +
      '<div class="footer-meta"><span>© ' + new Date().getFullYear() + ' ' + safeSite + '. Todos os direitos reservados.</span><span>' + safeSiteUrl + ' · Jornalismo e análises de tênis</span></div>' +
    '</div></footer>\n</body>\n</html>\n';
}

const OFFICIAL_TENNIS_REFS = [
  { id: 'atp', label: 'ATP Tour — Site oficial', url: 'https://www.atptour.com/', keys: ['atp', 'djokovic', 'alcaraz', 'sinner', 'zverev', 'medvedev', 'shelton', 'masters', 'ranking atp', 'finals'] },
  { id: 'wta', label: 'WTA — Site oficial', url: 'https://www.wtatennis.com/', keys: ['wta', 'bia haddad', 'sabalenka', 'swiatek', 'gauff', 'rybakina', 'feminino', 'ranking wta'] },
  { id: 'ausopen', label: 'Australian Open — Site oficial', url: 'https://ausopen.com/', keys: ['australian open', 'melbourne', 'brisbane', 'adelaide', 'australia', 'austrália'] },
  { id: 'rg', label: 'Roland Garros — Site oficial', url: 'https://www.rolandgarros.com/', keys: ['roland garros', 'paris', 'saibro', 'aberto da franca', 'aberto da frança'] },
  { id: 'wimbledon', label: 'Wimbledon — Site oficial', url: 'https://www.wimbledon.com/', keys: ['wimbledon', 'londres', 'grama', 'all england'] },
  { id: 'usopen', label: 'US Open — Site oficial', url: 'https://www.usopen.org/', keys: ['us open', 'nova york', 'new york', 'flushing'] },
  { id: 'cbt', label: 'CBT — Confederação Brasileira de Tênis', url: 'https://cbt-tenis.com.br/', keys: ['brasil', 'brasileir', 'fonseca', 'bia haddad', 'meligeni', 'wild', 'melo', 'stefani', 'guto miguel', 'cbt', 'copa davis'] },
  { id: 'itf', label: 'ITF — Federação Internacional de Tênis', url: 'https://www.itftennis.com/', keys: ['itf', 'challenger', 'juvenil', 'copa davis', 'billie jean', 'olimp'] },
];

function getOfficialRefsForPost(post) {
  const haystack = [post.title, post.category, Array.isArray(post.tags) ? post.tags.join(' ') : '', post.excerpt]
    .join(' ')
    .toLowerCase();
  const matched = [];
  for (const ref of OFFICIAL_TENNIS_REFS) {
    if (ref.keys.some((k) => haystack.includes(k))) {
      matched.push(ref);
    }
    if (matched.length >= 3) break;
  }
  const defaults = [OFFICIAL_TENNIS_REFS[0], OFFICIAL_TENNIS_REFS[1], OFFICIAL_TENNIS_REFS[7]];
  for (const d of defaults) {
    if (matched.length >= 2) break;
    if (!matched.some((m) => m.id === d.id)) matched.push(d);
  }
  return matched.slice(0, 3);
}

function saveStaticArticles(posts) {
  fs.mkdirSync(ARTICLES_DIR, { recursive: true });
  const published = posts.filter((p) => !p.draft && p.slug);
  let count = 0;
  for (const post of published) {
    const safeSlug = slugify(post.slug || post.title);
    if (!safeSlug) continue;
    const outDir = path.join(ARTICLES_DIR, safeSlug);
    fs.mkdirSync(outDir, { recursive: true });
    const canonicalUrl = SITE_URL + '/artigos/' + encodeURIComponent(safeSlug) + '/';
    const src = post.sourceUrl ? safeLinkUrl(post.sourceUrl) : null;
    const related = published
      .filter((p) => p.slug !== post.slug)
      .sort((a, b) => {
        const aSame = String(a.category || '').toLowerCase() === String(post.category || '').toLowerCase() ? 1 : 0;
        const bSame = String(b.category || '').toLowerCase() === String(post.category || '').toLowerCase() ? 1 : 0;
        if (aSame !== bSame) return bSame - aSame;
        return (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0);
      })
      .slice(0, 3);
    const relatedHtml = related.length
      ? '<section class="related-section" aria-label="Leia também"><h2>Leia também</h2><div class="related-grid">' +
          related.map((r) => {
            const rSlug = slugify(r.slug || r.title);
            return '<a class="related-card" href="/artigos/' + encodeURIComponent(rSlug) + '/">' +
              '<div><div class="meta"><span>' + escapeHtml(r.category || 'Tênis') + '</span><span>·</span><span>' + escapeHtml(formatPtDate(r.date)) + '</span></div>' +
              '<strong>' + escapeHtml(r.title) + '</strong></div>' +
              '<span class="read-link">Ler artigo →</span></a>';
          }).join('') +
        '</div></section>'
      : '';
    const affiliateHtml = AFFILIATE_URL
      ? '<aside class="affiliate-box" aria-label="Recomendação de parceiro">' +
          '<span class="affiliate-kicker">Recomendação do ' + escapeHtml(SITE_NAME) + '</span>' +
          '<h3>Confira nossa seleção especial para fãs de tênis</h3>' +
          '<p>Equipamentos, acessórios e ofertas selecionadas para quem acompanha e pratica o esporte.</p>' +
          '<a class="cta-btn" href="' + escapeHtml(AFFILIATE_URL) + '" target="_blank" rel="sponsored noopener noreferrer">Ver ofertas e recomendações →</a>' +
          '<p class="affiliate-note">Link de parceiro: podemos receber uma pequena comissão sem custo extra para você.</p>' +
        '</aside>'
      : '';
    const officialRefs = getOfficialRefsForPost(post);
    const officialRefsHtml =
      '<section class="official-refs" aria-label="Fontes e sites oficiais">' +
        '<strong>Fontes e sites oficiais relacionados</strong>' +
        '<ul>' +
          officialRefs.map((ref) => '<li><a href="' + escapeHtml(ref.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(ref.label) + '</a></li>').join('') +
        '</ul>' +
      '</section>';
    const bodyHtml =
      '<article class="article-shell">' +
        '<a class="back-btn" href="/">← Voltar para notícias</a>' +
        '<div class="meta"><span>' + escapeHtml(post.category || 'Tênis') + '</span><span>·</span><span>' + escapeHtml(formatPtDate(post.date)) + '</span><span>·</span><span>' + escapeHtml(post.readingMinutes || 2) + ' min de leitura</span></div>' +
        '<h1>' + escapeHtml(post.title) + '</h1>' +
        '<p class="article-lead">' + escapeHtml(post.excerpt || '') + '</p>' +
        '<img class="article-cover" src="../../assets/quadra-noite.jpg" alt="' + escapeHtml(post.title) + '" onerror="this.style.display=\'none\'" />' +
        '<div class="article-body">' + renderMarkdownStatic(post.contentMarkdown || '', post.title) + '</div>' +
        (src ? '<p style="margin-top:24px;font-size:0.84rem;color:#64748b;">Referência: <a href="' + escapeHtml(src) + '" target="_blank" rel="noopener noreferrer">abrir fonte original</a></p>' : '') +
        officialRefsHtml +
        affiliateHtml +
        relatedHtml +
      '</article>';
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: String(post.title || ''),
      description: String(post.metaDescription || post.excerpt || ''),
      datePublished: post.date || new Date().toISOString(),
      dateModified: post.date || new Date().toISOString(),
      image: [SITE_URL + '/assets/quadra-noite.jpg'],
      author: { '@type': 'Organization', name: String(post.author || DEFAULT_AUTHOR) },
      publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL + '/' },
      mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
    };
    const html = renderStaticPageShell({
      title: String(post.title || SITE_NAME) + ' — ' + SITE_NAME,
      description: String(post.metaDescription || post.excerpt || ''),
      canonicalUrl,
      ogType: 'article',
      ogImage: SITE_URL + '/assets/quadra-noite.jpg',
      jsonLd,
      bodyHtml,
    });
    fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
    count++;
  }
  console.log('Páginas HTML geradas em artigos/:', count);
}

function saveInstitutionalPages() {
  const updatedStr = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' }).format(new Date());
  const pages = [
    {
      dir: 'sobre',
      title: 'Sobre o ' + SITE_NAME,
      desc: 'Conheça a missão editorial, a cobertura de ATP, WTA, Grand Slams e tênis brasileiro do ' + SITE_NAME + '.',
      kicker: 'Institucional · Quem somos',
      lead: 'Portal independente dedicado à cobertura diária dos circuitos ATP, WTA, Grand Slams e tênis brasileiro.',
      body:
        '<h2>Nossa missão editorial</h2><p>O <strong>' + escapeHtml(SITE_NAME) + '</strong> nasceu com o propósito de oferecer ao torcedor brasileiro uma leitura clara, aprofundada e confiável sobre o tênis mundial.</p>' +
        '<h2>O que cobrimos</h2><ul><li><strong>Circuitos ATP e WTA:</strong> acompanhamento semanal dos torneios 250, 500, Masters 1000 e Finals.</li><li><strong>Grand Slams:</strong> Australian Open, Roland Garros, Wimbledon e US Open.</li><li><strong>Tênis Brasileiro:</strong> atletas do Brasil em simples, duplas e Challengers.</li><li><strong>Análises:</strong> tática, preparo físico e bastidores da temporada.</li></ul>' +
        '<h2>Compromisso com a transparência</h2><p>Conteúdo produzido por <strong>' + escapeHtml(DEFAULT_AUTHOR) + '</strong> com foco em originalidade e respeito aos fatos. Atualizações diárias às <strong>07h, 13h e 20h (Brasília)</strong>.</p>' +
        '<p>Dúvidas ou sugestões? Acesse <a href="/contato/">Contato</a> ou escreva para <a href="mailto:' + CONTACT_EMAIL + '">' + CONTACT_EMAIL + '</a>.</p>',
    },
    {
      dir: 'contato',
      title: 'Contato — ' + SITE_NAME,
      desc: 'Fale com a redação do ' + SITE_NAME + ' para sugestões de pauta, correções, parcerias ou LGPD.',
      kicker: 'Institucional · Redação',
      lead: 'Canal direto com a equipe do ' + SITE_NAME + ' para leitores, assessorias, correções e solicitações de privacidade.',
      body:
        '<p>Utilize o e-mail oficial abaixo para falar com a nossa equipe:</p>' +
        '<p><a class="cta-btn" href="mailto:' + CONTACT_EMAIL + '">Enviar e-mail para ' + CONTACT_EMAIL + '</a></p>' +
        '<div class="info-grid">' +
          '<div class="info-card"><h3>Sugestões de pauta</h3><p>Envie temas, torneios ou histórias do tênis brasileiro para análise.</p></div>' +
          '<div class="info-card"><h3>Correções</h3><p>Informe o título do artigo para revisarmos informações com prioridade.</p></div>' +
          '<div class="info-card"><h3>Parcerias</h3><p>Propostas comerciais e colaborações ligadas ao esporte.</p></div>' +
          '<div class="info-card"><h3>Privacidade e LGPD</h3><p>Dúvidas sobre cookies, anúncios ou direitos previstos na LGPD.</p></div>' +
        '</div>' +
        '<p class="legal-note">Respondemos em até 48 horas úteis. Consulte também nossa <a href="/privacidade/">Política de Privacidade</a> e <a href="/termos/">Termos de Uso</a>.</p>',
    },
    {
      dir: 'privacidade',
      title: 'Política de Privacidade — ' + SITE_NAME,
      desc: 'Saiba como o ' + SITE_NAME + ' trata dados pessoais, cookies do Google AdSense e direitos conforme a LGPD.',
      kicker: 'Legal · Transparência e LGPD',
      lead: 'Saiba como o ' + SITE_NAME + ' (' + SITE_URL + ') coleta, utiliza e protege informações dos visitantes.',
      body:
        '<p>A privacidade dos nossos leitores é prioridade. Esta política segue a <strong>Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018)</strong>.</p>' +
        '<h2>1. Informações técnicas</h2><p>Serviços de infraestrutura (como a Cloudflare) podem registrar dados técnicos padrão (IP, navegador, horário) para segurança e desempenho.</p>' +
        '<h2>2. Cookies e publicidade (Google AdSense)</h2><p>Fornecedores terceiros, incluindo o <strong>Google</strong>, utilizam cookies para veicular anúncios com base em visitas anteriores. Você pode desativar anúncios personalizados em <a href="https://adssettings.google.com/" target="_blank" rel="noopener noreferrer">Configurações de Anúncios do Google</a> ou <a href="https://www.aboutads.info/choices/" target="_blank" rel="noopener noreferrer">aboutads.info</a>. Veja também a <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Política de Privacidade do Google</a>.</p>' +
        '<h2>3. Seus direitos (LGPD)</h2><p>Você pode solicitar acesso, correção ou exclusão de dados enviados voluntariamente pelo e-mail <a href="mailto:' + CONTACT_EMAIL + '">' + CONTACT_EMAIL + '</a>.</p>' +
        '<p class="legal-note">Última atualização: ' + updatedStr + '.</p>',
    },
    {
      dir: 'termos',
      title: 'Termos de Uso — ' + SITE_NAME,
      desc: 'Termos e condições de navegação do portal ' + SITE_NAME + '.',
      kicker: 'Legal · Condições de navegação',
      lead: 'Regras e diretrizes para utilização dos conteúdos do ' + SITE_NAME + '.',
      body:
        '<p>Ao acessar <strong>' + escapeHtml(SITE_NAME) + '</strong> (' + escapeHtml(SITE_URL) + '), você concorda com estes termos.</p>' +
        '<h2>1. Finalidade informativa</h2><p>Todo o conteúdo possui caráter exclusivamente informativo e jornalístico sobre tênis.</p>' +
        '<h2>2. Propriedade intelectual</h2><p>Textos originais e organização editorial são protegidos por direitos autorais. É permitida citação breve com link para a fonte.</p>' +
        '<h2>3. Links externos e afiliados</h2><p>Alguns artigos podem conter links para fontes externas e recomendações de parceiros identificadas de forma transparente.</p>' +
        '<p class="legal-note">Dúvidas: <a href="mailto:' + CONTACT_EMAIL + '">' + CONTACT_EMAIL + '</a>.</p>',
    },
  ];
  for (const p of pages) {
    fs.mkdirSync(path.resolve(p.dir), { recursive: true });
    const html = renderStaticPageShell({
      title: p.title,
      description: p.desc,
      canonicalUrl: SITE_URL + '/' + p.dir + '/',
      ogType: 'website',
      bodyHtml:
        '<article class="article-shell">' +
          '<a class="back-btn" href="/">← Voltar para notícias</a>' +
          '<div class="meta"><span>' + p.kicker + '</span></div>' +
          '<h1>' + escapeHtml(p.title.replace(' — ' + SITE_NAME, '')) + '</h1>' +
          '<p class="article-lead">' + escapeHtml(p.lead) + '</p>' +
          '<div class="article-body">' + p.body + '</div>' +
        '</article>',
    });
    fs.writeFileSync(path.resolve(p.dir, 'index.html'), html, 'utf8');
  }
}

function saveSitemap(posts) {
  const today = new Date().toISOString().slice(0, 10);
  const seenSlugs = new Set();
  const articleUrls = [];
  for (const p of posts) {
    if (!p || p.draft || !p.slug) continue;
    const safeSlug = slugify(p.slug || p.title);
    if (!safeSlug || seenSlugs.has(safeSlug)) continue;
    seenSlugs.add(safeSlug);
    articleUrls.push(
      '<url><loc>' +
        escapeXml(SITE_URL + '/artigos/' + encodeURIComponent(safeSlug) + '/') +
        '</loc><lastmod>' +
        escapeXml(String(p.date || today).slice(0, 10)) +
        '</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>',
    );
    if (articleUrls.length >= 500) break;
  }
  const urls = [
    '<url><loc>' + escapeXml(SITE_URL + '/') + '</loc><lastmod>' + today + '</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>',
    ...articleUrls,
    '<url><loc>' + escapeXml(SITE_URL + '/sobre/') + '</loc><lastmod>' + today + '</lastmod><changefreq>monthly</changefreq><priority>0.4</priority></url>',
    '<url><loc>' + escapeXml(SITE_URL + '/contato/') + '</loc><lastmod>' + today + '</lastmod><changefreq>monthly</changefreq><priority>0.4</priority></url>',
    '<url><loc>' + escapeXml(SITE_URL + '/privacidade/') + '</loc><lastmod>' + today + '</lastmod><changefreq>monthly</changefreq><priority>0.3</priority></url>',
    '<url><loc>' + escapeXml(SITE_URL + '/termos/') + '</loc><lastmod>' + today + '</lastmod><changefreq>monthly</changefreq><priority>0.3</priority></url>',
  ];
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ' +
    urls.join('\n  ') +
    '\n</urlset>\n';
  fs.writeFileSync(SITEMAP_FILE, xml, 'utf8');
}

function saveRobotsTxt() {
  fs.writeFileSync(ROBOTS_FILE, 'User-agent: *\nAllow: /\n\nSitemap: ' + SITE_URL + '/sitemap.xml\n', 'utf8');
}

function extractInteractionText(data) {
  if (!data || typeof data !== 'object') return '';
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  const chunks = [];
  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (step && step.type === 'model_output' && Array.isArray(step.content)) {
        for (const block of step.content) {
          if (block && block.type === 'text' && typeof block.text === 'string') {
            chunks.push(block.text);
          }
        }
      }
    }
  }
  if (chunks.length === 0 && Array.isArray(data.outputs)) {
    for (const item of data.outputs) {
      if (item && item.type === 'text' && typeof item.text === 'string') {
        chunks.push(item.text);
      }
    }
  }
  return chunks.join('').trim();
}

function parseArticleJson(raw) {
  const cleaned = raw
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

const MIN_WORDS = 2000;

function countWords(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

async function callGeminiJson(systemInstruction, input, schema) {
  const attempts = [
    { model: 'gemini-helium', waitMs: 0 },
    { model: 'gemini-helium', waitMs: 3000 },
    { model: 'gemini-3.5-flash-lite', waitMs: 5000 },
  ];

  let lastError = null;
  for (const attempt of attempts) {
    if (attempt.waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, attempt.waitMs));
    }
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': GEMINI_API_KEY,
      },
      body: JSON.stringify({
        model: attempt.model,
        store: false,
        generation_config: { thinking_level: attempt.model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
        system_instruction: systemInstruction,
        input,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      lastError = new Error('Falha na Gemini API (' + response.status + ', ' + attempt.model + '): ' + errText.slice(0, 300));
      if (response.status === 503 || response.status === 429 || response.status >= 500) {
        console.warn('Tentativa temporariamente indisponível (' + response.status + ' em ' + attempt.model + '), tentando novamente...');
        continue;
      }
      throw lastError;
    }

    const data = await response.json();
    const text = extractInteractionText(data);
    if (!text) {
      lastError = new Error(
        'A Gemini API retornou resposta vazia. Campos recebidos: ' + Object.keys(data || {}).join(', ') + ' | status: ' + (data?.status || 'desconhecido'),
      );
      continue;
    }
    return parseArticleJson(text);
  }
  throw lastError || new Error('Não foi possível gerar o artigo após múltiplas tentativas.');
}

async function generateArticle(item) {
  const systemInstruction =
    'Você é editor-chefe do blog esportivo ' + SITE_NAME + ' (' + SITE_URL + '). ' +
    "Tom jornalístico informativo, claro e envolvente em português do Brasil, ideal para leitores apaixonados por tênis." + ' ' +
    'Escreva um artigo jornalístico completo, aprofundado e 100% original em português do Brasil, com extensão OBRIGATÓRIA entre 2.100 e 2.500 palavras no campo bodyMarkdown (NUNCA escreva menos de 2.000 palavras). ' +
    'Baseie os fatos da notícia APENAS na pauta recebida: nunca invente placares exatos, declarações entre aspas, datas ou estatísticas específicas que não estejam na pauta. ' +
    'Para alcançar a profundidade editorial de 2.100 a 2.500 palavras de forma rica e sem enrolação, contextualize o tema com análise técnica e tática da modalidade, funcionamento do circuito, impacto na temporada, características de piso/preparo físico, perspectiva histórica geral do tênis moderno, próximos passos para o torcedor e uma seção de perguntas frequentes (FAQ). ' +
    'Não repita o título principal como # H1 no corpo do texto. Use subtítulos ## e ###, parágrafos densos (4 a 6 linhas cada) e listas com marcadores quando ajudar a escaneabilidade. ' +
    'Quando fizer sentido citar entidades oficiais (ATP Tour, WTA, ITF, CBT ou Grand Slams), utilize apenas links de páginas iniciais oficiais (ex.: https://www.atptour.com/, https://www.wtatennis.com/, https://www.itftennis.com/, https://cbt-tenis.com.br/) e nunca invente URLs profundas. ' +
    'Escolha uma categoria da lista: ' + CATEGORIES.join(', ') + '.';

  const draftInput =
    'Transforme esta pauta em uma reportagem/análise longa e aprofundada em Markdown, com OBRIGATORIAMENTE entre 2.100 e 2.500 palavras em bodyMarkdown:\n' +
    'Título da pauta: ' + item.title + '\n' +
    'Fonte: ' + item.source + '\n' +
    'Resumo: ' + (item.description || 'Sem resumo adicional.') + '\n' +
    'Data de referência: ' + (item.pubDate || new Date().toISOString()) + '\n\n' +
    'Siga esta estrutura editorial obrigatória (escrevendo parágrafos completos e detalhados em cada seção, sem repetir o título principal como H1):\n' +
    '1. Introdução contextualizada (3 parágrafos longos, ~250 palavras)\n' +
    '2. ## O que aconteceu e os detalhes centrais da pauta (3 a 4 parágrafos, ~300 palavras)\n' +
    '3. ## Contexto no circuito e impacto na temporada (4 parágrafos, ~350 palavras)\n' +
    '4. ## Análise técnica e tática (4 parágrafos + lista de fatores-chave, ~380 palavras)\n' +
    '5. ## Cenário histórico e evolução do tênis moderno (3 a 4 parágrafos, ~320 palavras)\n' +
    '6. ## Repercussão e o que observar daqui para frente (3 a 4 parágrafos, ~300 palavras)\n' +
    '7. ## Perguntas frequentes (FAQ) — 5 dúvidas detalhadas com ### (respostas de 1 parágrafo cada, ~320 palavras)\n' +
    '8. ## Conclusão (2 parágrafos sólidos, ~180 palavras)\n\n' +
    'Total esperado: ~2.400 palavras. Não economize texto nem resuma seções.';

  const article = await callGeminiJson(systemInstruction, draftInput, {
    type: 'object',
    properties: {
      title: { type: 'string' },
      slug: { type: 'string' },
      excerpt: { type: 'string' },
      metaDescription: { type: 'string' },
      category: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      bodyMarkdown: { type: 'string' },
    },
    required: ['title', 'slug', 'excerpt', 'metaDescription', 'category', 'tags', 'bodyMarkdown'],
  });

  let bestBody = String(article.bodyMarkdown || '').trim();
  let words = countWords(bestBody);

  for (let pass = 1; pass <= 2 && words < MIN_WORDS; pass++) {
    const missing = Math.max(400, 2250 - words);
    console.log('Rascunho com ' + words + ' palavras (abaixo da meta de ' + MIN_WORDS + '). Expandindo (' + pass + '/2)...');
    try {
      const expandInput =
        'O artigo abaixo está com apenas ' + words + ' palavras, mas precisa ter entre 2.150 e 2.500 palavras para publicação editorial.\n' +
        'Acrescente pelo menos ' + missing + ' palavras NOVAS e relevantes em português do Brasil.\n' +
        'REGRAS OBRIGATÓRIAS:\n' +
        '- PRESERVE todo o conteúdo e os subtítulos já existentes (não resuma nem corte parágrafos).\n' +
        '- Aprofunde cada seção com mais contexto do circuito, nuances técnicas/táticas, preparação física, dinâmica de superfície e leitura estratégica do tênis.\n' +
        '- Se ajudar a atingir a meta com qualidade, adicione subseções ### úteis e mais 2 perguntas na seção de FAQ.\n' +
        '- NÃO invente placares exatos, declarações entre aspas, datas ou estatísticas não presentes na pauta original.\n' +
        '- Pauta original: ' + item.title + ' (' + item.source + ')\n\n' +
        'TEXTO ATUAL (para expandir sem cortar nada):\n' + bestBody;

      const expanded = await callGeminiJson(
        'Você é editor sênior de tênis no blog ' + SITE_NAME + '. Sua única tarefa é devolver o artigo completo EXPANDIDO em bodyMarkdown com entre 2.150 e 2.500 palavras, sem resumir e sem inventar fatos.',
        expandInput,
        {
          type: 'object',
          properties: {
            bodyMarkdown: { type: 'string' },
          },
          required: ['bodyMarkdown'],
        },
      );

      const candidateBody = String(expanded.bodyMarkdown || '').trim();
      const candidateWords = countWords(candidateBody);
      if (candidateWords > words) {
        bestBody = candidateBody;
        words = candidateWords;
      } else {
        break;
      }
    } catch (err) {
      console.warn('Falha ao expandir artigo (mantendo melhor versão com ' + words + ' palavras):', err.message);
      break;
    }
  }

  article.bodyMarkdown = bestBody;
  return article;
}

function buildRecord(article, sourceItem) {
  const now = new Date();
  const dateIso = now.toISOString();
  const safeSlug = slugify(article.slug || article.title) || 'artigo-' + now.getTime();
  const words = String(article.bodyMarkdown || '').trim().split(/\s+/).filter(Boolean).length;
  const readingMinutes = Math.max(1, Math.round(words / 200));

  return {
    id: dateIso.slice(0, 10) + '-' + safeSlug,
    slug: safeSlug,
    title: article.title,
    excerpt: article.excerpt,
    metaDescription: article.metaDescription,
    category: article.category || CATEGORIES[0],
    tags: Array.isArray(article.tags) ? article.tags : [],
    author: DEFAULT_AUTHOR,
    date: dateIso,
    readingMinutes,
    draft: PUBLISH_AS_DRAFT,
    sourceTitle: sourceItem.title,
    sourceUrl: sourceItem.link,
    contentMarkdown: String(article.bodyMarkdown || '').trim(),
  };
}

function writeIndividualFile(record) {
  if (ARTICLE_FORMAT === 'json') return null;
  fs.mkdirSync(POSTS_DIR, { recursive: true });
  const datePrefix = record.date.slice(0, 10);
  const targetPath = path.join(POSTS_DIR, datePrefix + '-' + record.slug + '.' + ARTICLE_FORMAT);
  const tagsYaml = '[' + record.tags.map((t) => JSON.stringify(String(t))).join(', ') + ']';
  const markdown = [
    '---',
    'title: ' + JSON.stringify(String(record.title)),
    'slug: ' + JSON.stringify(record.slug),
    'description: ' + JSON.stringify(String(record.metaDescription || record.excerpt)),
    'excerpt: ' + JSON.stringify(String(record.excerpt)),
    'category: ' + JSON.stringify(String(record.category)),
    'tags: ' + tagsYaml,
    'author: ' + JSON.stringify(record.author),
    'date: ' + JSON.stringify(record.date),
    'readingTime: "' + record.readingMinutes + ' min"',
    'draft: ' + (record.draft ? 'true' : 'false'),
    'sourceUrl: ' + JSON.stringify(record.sourceUrl),
    '---',
    '',
    record.contentMarkdown,
    '',
  ].join('\n');
  fs.writeFileSync(targetPath, markdown, 'utf8');
  return targetPath;
}

async function main() {
  const history = new Set(loadJsonArray(HISTORY_FILE));
  const posts = loadJsonArray(INDEX_FILE);
  for (const p of posts) {
    if (p && p.sourceUrl) history.add(p.sourceUrl);
  }

  const candidates = [];
  for (const feed of FEEDS) {
    try {
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': 'NoticiasDoTenisBot/1.0 (+https://noticiasdotenis.shop)' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const xml = await res.text();
      candidates.push(...parseRssItems(xml, feed.name, feed.category));
    } catch (err) {
      console.warn('Feed indisponível:', feed.name, err.message);
    }
  }

  const fresh = candidates.filter((item) => !history.has(item.link)).slice(0, MAX_ARTICLES);
  const newRecords = [];
  if (fresh.length === 0) {
    console.log('Nenhuma pauta inédita encontrada nos feeds. Atualizando páginas HTML e sitemap existentes.');
  } else {
    for (const item of fresh) {
      console.log('Gerando artigo para:', item.title);
      const generated = await generateArticle(item);
      const record = buildRecord(generated, item);
      newRecords.push(record);
      writeIndividualFile(record);
      history.add(item.link);
      const wordCount = countWords(record.contentMarkdown);
      console.log('Artigo pronto:', record.slug, '(' + wordCount + ' palavras)');
    }
  }

  const seenSlugs = new Set();
  const updatedPosts = [];
  for (const entry of [...newRecords, ...posts]) {
    if (!entry) continue;
    const key = entry.slug ? slugify(entry.slug) : '';
    if (key && seenSlugs.has(key)) continue;
    if (key) seenSlugs.add(key);
    updatedPosts.push(entry);
    if (updatedPosts.length >= 120) break;
  }
  fs.mkdirSync(path.dirname(INDEX_FILE), { recursive: true });
  fs.writeFileSync(INDEX_FILE, JSON.stringify(updatedPosts, null, 2) + '\n', 'utf8');
  saveStaticArticles(updatedPosts);
  saveInstitutionalPages();
  saveSitemap(updatedPosts);
  saveRobotsTxt();
  saveHistory(Array.from(history));
  console.log('Páginas HTML, posts/index.json, sitemap.xml e robots.txt atualizados com sucesso!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
