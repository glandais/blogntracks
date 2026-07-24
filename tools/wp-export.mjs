#!/usr/bin/env node
// Exporte le contenu d'un WordPress (via l'API REST publique) vers des page
// bundles Hugo en Markdown. Télécharge les images localement, conserve les
// iframes (Strava), reproduit les permaliens /AAAA/MM/slug/.
//
// Usage:
//   node tools/wp-export.mjs                 # tout, avec images
//   node tools/wp-export.mjs --no-images     # markdown seul (images = URL WP)
//   node tools/wp-export.mjs --limit 3       # n'exporte que N articles (test)

import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const BASE = process.env.WP_BASE || 'https://gabriel.landais.org';
const OUT = 'content';
const args = process.argv.slice(2);
const DOWNLOAD_IMAGES = !args.includes('--no-images');
const LIMIT = args.includes('--limit') ? parseInt(args[args.indexOf('--limit') + 1], 10) : Infinity;

// --- Turndown : HTML -> Markdown, iframes/scripts conservés en HTML brut ---
const td = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
});
td.use(gfm);
td.keep(['iframe', 'script', 'blockquote']); // Strava, embeds, citations Twitter/Insta
// figure/figcaption -> image markdown + légende en italique
td.addRule('figure', {
  filter: 'figure',
  replacement: (content) => `\n\n${content.trim()}\n\n`,
});
td.addRule('figcaption', {
  filter: 'figcaption',
  replacement: (content) => (content.trim() ? `\n*${content.trim()}*\n` : ''),
});

// --- utilitaires ---
const decode = (s = '') =>
  cheerio.load(`<x>${s}</x>`)('x').text(); // décode les entités HTML des titres

const yaml = (v) => JSON.stringify(v ?? ''); // une chaîne JSON est un scalaire YAML valide

const pad = (n) => String(n).padStart(2, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getAll(type) {
  const out = [];
  for (let page = 1; ; page++) {
    const url = `${BASE}/wp-json/wp/v2/${type}?per_page=100&page=${page}&_embed=1`;
    const res = await fetch(url);
    if (res.status === 400) break; // page au-delà du total
    if (!res.ok) throw new Error(`${type} p${page}: HTTP ${res.status}`);
    const batch = await res.json();
    if (!batch.length) break;
    out.push(...batch);
    const total = parseInt(res.headers.get('x-wp-totalpages') || '1', 10);
    if (page >= total) break;
  }
  return out;
}

function termNames(item, taxonomy) {
  const groups = item?._embedded?.['wp:term'] || [];
  const flat = groups.flat();
  return flat.filter((t) => t?.taxonomy === taxonomy).map((t) => decode(t.name));
}

async function downloadImage(src, bundleDir) {
  try {
    const u = new URL(src, BASE);
    // ne rapatrie que les médias hébergés sur le site source
    if (!u.hostname.endsWith(new URL(BASE).hostname)) return null;
    let name = path.basename(decodeURIComponent(u.pathname));
    // enlève le suffixe de taille WP (-1024x768) pour viser l'original
    const orig = name.replace(/-\d+x\d+(\.\w+)$/, '$1');
    for (const candidate of [orig, name]) {
      const tryUrl = new URL(u.pathname.replace(name, candidate), BASE).href;
      const res = await fetch(tryUrl);
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        await fs.writeFile(path.join(bundleDir, candidate), buf);
        return candidate;
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function processContent(html, bundleDir) {
  const $ = cheerio.load(html, null, false);
  // images : télécharge + réécrit en chemin relatif, nettoie srcset/sizes
  const imgs = $('img').toArray();
  for (const el of imgs) {
    const $img = $(el);
    $img.removeAttr('srcset').removeAttr('sizes').removeAttr('loading').removeAttr('decoding');
    const src = $img.attr('src');
    if (!src) continue;
    if (DOWNLOAD_IMAGES) {
      const local = await downloadImage(src, bundleDir);
      if (local) $img.attr('src', `./${local}`);
      else $img.attr('src', new URL(src, BASE).href); // fallback URL absolue
    } else {
      $img.attr('src', new URL(src, BASE).href);
    }
    $img.removeAttr('class').removeAttr('width').removeAttr('height');
  }
  // liens vers des fichiers média -> URL absolue (évite les liens cassés)
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href && href.startsWith('/')) $(el).attr('href', new URL(href, BASE).href);
  });
  return td.turndown($.html());
}

async function exportType(type, subdir) {
  const items = (await getAll(type)).slice(0, LIMIT);
  console.log(`\n${type}: ${items.length} éléments`);
  let ok = 0;
  for (const it of items) {
    const d = new Date(it.date);
    const y = d.getFullYear();
    const m = pad(d.getMonth() + 1);
    const slug = it.slug;
    const bundleDir =
      type === 'posts'
        ? path.join(OUT, subdir, String(y), m, slug)
        : path.join(OUT, subdir, slug);
    await fs.mkdir(bundleDir, { recursive: true });

    const md = await processContent(it.content?.rendered || '', bundleDir);

    const cats = termNames(it, 'category');
    const tags = termNames(it, 'post_tag');
    const author = it?._embedded?.author?.[0]?.name;

    const fm = [
      '---',
      `title: ${yaml(decode(it.title?.rendered || slug))}`,
      `date: ${yaml(it.date)}`,
      it.modified ? `lastmod: ${yaml(it.modified)}` : null,
      `slug: ${yaml(slug)}`,
      'draft: false',
      author ? `author: ${yaml(author)}` : null,
      cats.length ? `categories: [${cats.map(yaml).join(', ')}]` : null,
      tags.length ? `tags: [${tags.map(yaml).join(', ')}]` : null,
      it.excerpt?.rendered
        ? `summary: ${yaml(decode(it.excerpt.rendered).replace(/\s+/g, ' ').trim().slice(0, 300))}`
        : null,
      `wp_id: ${it.id}`,
      '---',
      '',
    ]
      .filter((l) => l !== null)
      .join('\n');

    await fs.writeFile(path.join(bundleDir, 'index.md'), fm + md + '\n');
    ok++;
    process.stdout.write(`  ✓ ${y}/${m}/${slug}\n`);
  }
  return ok;
}

const posts = await exportType('posts', 'posts');
const pages = await exportType('pages', '');
console.log(`\nTerminé : ${posts} articles, ${pages} pages.`);
