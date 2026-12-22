// scripts/auto-publish.mjs
// Zero-dependency Node.js 22 script for Cloudflare Pages + GitHub Actions
// Domain: https://noticiasdotenis.shop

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

function loadHistory() {
  if (!fs.existsSync(HISTORY_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(urls) {
  fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(urls.slice(-500), null, 2) + '\n', 'utf8');
}

async function generateArticle(item) {
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': GEMINI_API_KEY,
    },
    body: JSON.stringify({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'Você é editor-chefe do blog ' + SITE_NAME + ' (' + SITE_URL + '). ' +
        "Tom jornalístico informativo, claro e envolvente em português do Brasil, ideal para leitores apaixonados por tênis." + ' ' +
        'Escreva um artigo 100% original em português do Brasil baseado APENAS nos fatos presentes na pauta recebida. ' +
        'Não invente placares, declarações ou estatísticas que não estejam na pauta. ' +
        'Escolha uma categoria da lista: ' + CATEGORIES.join(', ') + '.',
      input:
        'Transforme esta pauta em um artigo pronto para publicação em Markdown (com subtítulos H2, parágrafos objetivos e conclusão):\n' +
        'Título da pauta: ' + item.title + '\n' +
        'Fonte: ' + item.source + '\n' +
        'Resumo: ' + (item.description || 'Sem resumo adicional.') + '\n' +
        'Data de referência: ' + (item.pubDate || new Date().toISOString()),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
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
        },
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error('Falha na Gemini API (' + response.status + '): ' + errText.slice(0, 300));
  }

  const data = await response.json();
  const text = data.output_text || '';
  if (!text) {
    throw new Error('A Gemini API retornou resposta vazia.');
  }
  return JSON.parse(text);
}

function writeArticleFile(article, sourceItem) {
  const now = new Date();
  const dateIso = now.toISOString();
  const datePrefix = dateIso.slice(0, 10);
  const safeSlug = slugify(article.slug || article.title) || 'artigo-' + now.getTime();
  const words = String(article.bodyMarkdown || '').trim().split(/\s+/).filter(Boolean).length;
  const readingMinutes = Math.max(1, Math.round(words / 200));

  fs.mkdirSync(POSTS_DIR, { recursive: true });
  const targetPath = path.join(POSTS_DIR, datePrefix + '-' + safeSlug + '.' + ARTICLE_FORMAT);

  if (ARTICLE_FORMAT === 'json') {
    const payload = {
      title: article.title,
      slug: safeSlug,
      description: article.metaDescription,
      excerpt: article.excerpt,
      category: article.category,
      tags: article.tags,
      author: DEFAULT_AUTHOR,
      date: dateIso,
      readingMinutes,
      draft: PUBLISH_AS_DRAFT,
      sourceTitle: sourceItem.title,
      sourceUrl: sourceItem.link,
      contentMarkdown: article.bodyMarkdown,
    };
    fs.writeFileSync(targetPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    return targetPath;
  }

  const tagsYaml = '[' + (article.tags || []).map((t) => JSON.stringify(String(t))).join(', ') + ']';
  const markdown = [
    '---',
    'title: ' + JSON.stringify(String(article.title || '')),
    'slug: ' + JSON.stringify(safeSlug),
    'description: ' + JSON.stringify(String(article.metaDescription || article.excerpt || '')),
    'excerpt: ' + JSON.stringify(String(article.excerpt || '')),
    'category: ' + JSON.stringify(String(article.category || CATEGORIES[0])),
    'tags: ' + tagsYaml,
    'author: ' + JSON.stringify(DEFAULT_AUTHOR),
    'date: ' + JSON.stringify(dateIso),
    'readingTime: "' + readingMinutes + ' min"',
    'draft: ' + (PUBLISH_AS_DRAFT ? 'true' : 'false'),
    'sourceUrl: ' + JSON.stringify(sourceItem.link),
    '---',
    '',
    String(article.bodyMarkdown || '').trim(),
    '',
  ].join('\n');

  fs.writeFileSync(targetPath, markdown, 'utf8');
  return targetPath;
}

async function main() {
  const history = new Set(loadHistory());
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
  if (fresh.length === 0) {
    console.log('Nenhuma pauta inédita encontrada nos feeds.');
    return;
  }

  for (const item of fresh) {
    console.log('Gerando artigo para:', item.title);
    const generated = await generateArticle(item);
    const filePath = writeArticleFile(generated, item);
    history.add(item.link);
    console.log('Salvo em:', filePath);
  }

  saveHistory(Array.from(history));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
