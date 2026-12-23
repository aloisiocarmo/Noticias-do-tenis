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

function saveSitemap(posts) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    '<url><loc>' + escapeXml(SITE_URL + '/') + '</loc><lastmod>' + today + '</lastmod><priority>1.0</priority></url>',
    ...posts
      .filter((p) => !p.draft && p.slug)
      .slice(0, 200)
      .map(
        (p) =>
          '<url><loc>' +
          escapeXml(SITE_URL + '/#/artigo/' + p.slug) +
          '</loc><lastmod>' +
          escapeXml(String(p.date || today).slice(0, 10)) +
          '</lastmod></url>',
      ),
  ];
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ' +
    urls.join('\n  ') +
    '\n</urlset>\n';
  fs.writeFileSync(SITEMAP_FILE, xml, 'utf8');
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
  if (fresh.length === 0) {
    console.log('Nenhuma pauta inédita encontrada nos feeds.');
    return;
  }

  const newRecords = [];
  for (const item of fresh) {
    console.log('Gerando artigo para:', item.title);
    const generated = await generateArticle(item);
    const record = buildRecord(generated, item);
    newRecords.push(record);
    writeIndividualFile(record);
    history.add(item.link);
    const wordCount = record.contentMarkdown.trim().split(/\s+/).filter(Boolean).length;
    console.log('Artigo pronto:', record.slug, '(' + wordCount + ' palavras)');
  }

  const updatedPosts = [...newRecords, ...posts].slice(0, 120);
  fs.mkdirSync(path.dirname(INDEX_FILE), { recursive: true });
  fs.writeFileSync(INDEX_FILE, JSON.stringify(updatedPosts, null, 2) + '\n', 'utf8');
  saveSitemap(updatedPosts);
  saveHistory(Array.from(history));
  console.log('posts/index.json e sitemap.xml atualizados com sucesso!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
