#!/usr/bin/env node
// Transforme les blocs <script ... wpgpxmaps({...})> hérités du plugin WordPress
// « WP GPX Maps » en shortcodes Hugo {{< gpxmap >}} + une ressource JSON par tracé.
// Extrait les coordonnées (mapData), la distance cumulée (graphDist) et
// l'élévation (graphEle) pour afficher carte Leaflet + profil d'altitude.
//
// Usage : node tools/gpx-to-shortcode.mjs   (idempotent — réexécutable)

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = 'content/posts';

// Extrait le tableau JSON équilibré qui suit `key :` (ex. mapData : [[..],[..]])
function extractArray(block, key) {
  const m = new RegExp(`${key}\\s*:`).exec(block);
  if (!m) return null;
  let i = block.indexOf('[', m.index);
  if (i < 0) return null;
  let depth = 0;
  for (let j = i; j < block.length; j++) {
    if (block[j] === '[') depth++;
    else if (block[j] === ']') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(block.slice(i, j + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// Réduit un tableau de points à ~max éléments (les tracés font des milliers de points)
function downsample(arr, max = 1500) {
  if (!arr || arr.length <= max) return arr;
  const step = Math.ceil(arr.length / max);
  const out = arr.filter((_, i) => i % step === 0);
  if (out[out.length - 1] !== arr[arr.length - 1]) out.push(arr[arr.length - 1]);
  return out;
}

async function walk(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (e.name === 'index.md') out.push(p);
  }
  return out;
}

const SCRIPT_RE = /<script\b[^>]*>([\s\S]*?)<\/script>/g;
const writes = [];
let filesChanged = 0;
let tracks = 0;

for (const file of await walk(ROOT)) {
  let md = await fs.readFile(file, 'utf8');
  if (!md.includes('wpgpxmaps')) continue;
  const bundle = path.dirname(file);
  let n = 0;

  let out = md.replace(SCRIPT_RE, (full, inner) => {
    if (!inner.includes('wpgpxmaps')) return full;
    const coords = downsample(extractArray(inner, 'mapData'));
    if (!coords || !coords.length) return ''; // bloc inexploitable -> supprimé
    const distRaw = extractArray(inner, 'graphDist');
    const eleRaw = extractArray(inner, 'graphEle');
    // même sous-échantillonnage que les coords pour garder l'alignement
    const factor = distRaw ? distRaw.length / coords.length : 1;
    const pick = (a) =>
      a ? coords.map((_, i) => a[Math.min(a.length - 1, Math.round(i * factor))]) : null;
    n++;
    const name = `gpx-track-${n}.json`;
    const data = { coords, dist: pick(distRaw), ele: pick(eleRaw) };
    // écriture synchrone différée via promesse collectée plus bas
    writes.push(fs.writeFile(path.join(bundle, name), JSON.stringify(data)));
    tracks++;
    return `{{< gpxmap src="${name}" >}}`;
  });

  // Nettoyage des résidus du plugin : crédit OSM + vignette statique .W.H.n.hash.jpg
  out = out
    .replace(/^©\s*\[OpenStreetMap\]\([^)]*\)\s*contributors\s*$/gm, '')
    .replace(/^\[!\[\]\([^)]*\.\d+\.\d+\.\d+\.[0-9a-f]{32}\.jpg[^)]*\)\]\([^)]*\)\s*$/gm, '')
    .replace(/^\[\]\([^)]*\.\d+\.\d+\.\d+\.[0-9a-f]{32}\.jpg\)\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n');

  if (out !== md) {
    await fs.writeFile(file, out);
    filesChanged++;
    process.stdout.write(`  ✓ ${file} (${n} tracé${n > 1 ? 's' : ''})\n`);
  }
}

// exécute les écritures de ressources JSON
await Promise.all(writes);
console.log(`\nTerminé : ${tracks} tracés dans ${filesChanged} articles.`);
