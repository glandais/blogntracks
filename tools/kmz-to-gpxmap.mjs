#!/usr/bin/env node
// Remplace les vieux embeds Google Maps « embedkmlgadget » (service iGoogle déprécié,
// et qui pointe vers /wp-content/ côté WordPress) par le shortcode {{< gpxmap >}}.
//
// Pour chaque bloc <script ... embedkmlgadget ... up_kml_url=…kmz> trouvé dans un
// article : télécharge le KMZ, en extrait les tracés (LineString) et écrit une
// ressource gpx-track-N.json dans le page bundle, au même format que
// tools/gpx-to-shortcode.mjs — plus un champ `breaks` marquant le début de chaque
// segment (une étape / demi-journée), que le shortcode colore différemment.
//
//   node tools/kmz-to-gpxmap.mjs           # dry-run : rapport seul
//   node tools/kmz-to-gpxmap.mjs --write   # applique
//
// Idempotent : une fois les <script> remplacés, il n'y a plus rien à faire.
// Sans dépendance externe (le KMZ est un zip, décompressé via node:zlib).

import fs from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

const WRITE = process.argv.includes("--write");
const ROOT = "content/posts";
const MAX_POINTS = 4000; // budget global de points pour un tracé (~1 pt / 400 m sur 1500 km)

/** Extrait un fichier d'une archive zip (KMZ) via le central directory. */
function unzip(buf, wanted) {
  // End Of Central Directory : signature 0x06054b50, cherchée depuis la fin
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("archive zip invalide (EOCD introuvable)");

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);

  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("entrée zip invalide");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);

    if (!wanted || name === wanted || name.endsWith(".kml")) {
      // le header local redonne les longueurs de nom/extra (souvent != central)
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(start, start + compSize);
      return method === 0 ? data : inflateRawSync(data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`fichier ${wanted} absent de l'archive`);
}

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function haversine(a, b) {
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Garde 1 point sur `step`, en conservant toujours le dernier (fin de segment). */
function downsample(arr, step) {
  if (step <= 1) return arr;
  const out = arr.filter((_, i) => i % step === 0);
  const last = arr[arr.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

/** KML -> [{coords:[[lat,lon,ele],…]}, …], un objet par LineString. */
function parseSegments(kml) {
  return [...kml.matchAll(/<Placemark>([\s\S]*?)<\/Placemark>/g)]
    .map((m) => m[1])
    .filter((b) => b.includes("<LineString"))
    .map((b) => {
      const raw = (b.match(/<coordinates>([\s\S]*?)<\/coordinates>/) || ["", ""])[1];
      const pts = raw
        .trim()
        .split(/\s+/)
        .map((t) => {
          const [lon, lat, ele] = t.split(",").map(Number);
          return [lat, lon, Number.isFinite(ele) ? ele : null];
        })
        .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      return { name: (b.match(/<name>([^<]*)<\/name>/) || [])[1] || "", pts };
    })
    .filter((s) => s.pts.length > 1);
}

/** Assemble les segments en {coords, breaks, dist, ele} pour le shortcode. */
function buildTrack(segments) {
  const coords = [];
  const breaks = [];
  const eleFlat = [];

  // La distance cumulée se calcule en pleine résolution : la mesurer après
  // sous-échantillonnage couperait les virages et raccourcirait le total de ~10 %.
  const flat = segments.flatMap((seg) => seg.pts);
  const cum = [0];
  for (let i = 1; i < flat.length; i++) {
    cum.push(cum[i - 1] + haversine(flat[i - 1], flat[i]));
  }

  // même pas d'échantillonnage pour tous les segments : densité relative préservée
  const step = Math.ceil(flat.length / MAX_POINTS);
  const dist = [];
  let offset = 0;

  for (const seg of segments) {
    breaks.push(coords.length);
    // indices retenus dans ce segment, en gardant toujours son dernier point
    const keep = seg.pts.map((_, i) => i).filter((i) => i % step === 0);
    if (keep[keep.length - 1] !== seg.pts.length - 1) keep.push(seg.pts.length - 1);
    for (const i of keep) {
      const [lat, lon, ele] = seg.pts[i];
      coords.push([+lat.toFixed(6), +lon.toFixed(6)]);
      dist.push(cum[offset + i]);
      eleFlat.push(ele);
    }
    offset += seg.pts.length;
  }

  // Beaucoup de KMZ « itinéraire planifié » n'ont pas d'altitude (que des 0) :
  // dans ce cas on n'écrit pas de profil plutôt qu'un profil plat et trompeur.
  const known = eleFlat.filter((e) => Number.isFinite(e));
  const zeros = known.filter((e) => e === 0).length;
  const usable =
    known.length === eleFlat.length &&
    known.length > 2 &&
    zeros / known.length < 0.5 &&
    Math.max(...known) - Math.min(...known) > 20;

  return {
    coords,
    breaks: breaks.length > 1 ? breaks : undefined,
    dist: dist.map((d) => +d.toFixed(1)),
    ele: usable ? known.map((e) => +e.toFixed(1)) : null,
  };
}

async function walk(dir, out = []) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.name === "index.md") out.push(p);
  }
  return out;
}

const SCRIPT_RE = /<script\b[^>]*>[\s\S]*?<\/script>/g;
let converted = 0;
let filesChanged = 0;

for (const file of await walk(ROOT)) {
  const md = await fs.readFile(file, "utf8");
  if (!md.includes("embedkmlgadget")) continue;

  const bundle = path.dirname(file);
  const blocks = md.match(SCRIPT_RE)?.filter((b) => b.includes("embedkmlgadget")) ?? [];
  let out = md;
  let n = 0;

  for (const block of blocks) {
    const m = block.match(/up_kml_url=([^&"'\s]+)/);
    if (!m) {
      console.warn(`  ! ${file} : up_kml_url introuvable, bloc laissé en place`);
      continue;
    }
    const url = decodeURIComponent(m[1].replace(/&amp;/g, "&"));

    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`  ! ${file} : ${url} -> HTTP ${res.status}, bloc laissé en place`);
      continue;
    }
    const kml = unzip(Buffer.from(await res.arrayBuffer()), "doc.kml").toString("utf8");
    const segments = parseSegments(kml);
    if (!segments.length) {
      console.warn(`  ! ${file} : aucun tracé dans ${path.basename(url)}`);
      continue;
    }

    const track = buildTrack(segments);
    const name = `gpx-track-${++n}.json`;
    const km = (track.dist[track.dist.length - 1] / 1000).toFixed(0);
    console.log(
      `  ${file}\n    ${path.basename(url)} -> ${name} : ` +
        `${segments.length} segments, ${track.coords.length} points, ${km} km, ` +
        `profil d'altitude ${track.ele ? "oui" : "non (absent du KMZ)"}`
    );

    if (WRITE) await fs.writeFile(path.join(bundle, name), JSON.stringify(track));
    out = out.replace(block, `{{< gpxmap src="${name}" >}}`);
    converted++;
  }

  if (out !== md) {
    filesChanged++;
    if (WRITE) await fs.writeFile(file, out);
  }
}

console.log(
  `\n${WRITE ? "Converti" : "À convertir"} : ${converted} carte(s) dans ${filesChanged} article(s).`
);
if (!WRITE) console.log("(dry-run — relancer avec --write pour appliquer)");
