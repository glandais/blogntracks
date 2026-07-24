#!/usr/bin/env node
// Réécrit les URL absolues https://gabriel.landais.org/... héritées de WordPress
// en liens locaux, pour qu'ils fonctionnent aussi en dev (hugo server).
//
//   node tools/fix-absolute-links.mjs           # dry-run : rapport seul
//   node tools/fix-absolute-links.mjs --write   # applique les modifications
//
// Trois familles de liens sont traitées :
//   1. articles   /AAAA/MM/JJ/slug/  -> /AAAA/MM/slug/   (permalien Hugo, sans le jour)
//   2. pièces WP  /wp-content/uploads/.../img.jpg -> ./img.jpg (image du page bundle)
//   3. pages de   /AAAA/MM/slug/image-slug/ -> ./image.jpg     (la page « attachment »
//      pièce jointe                                             WP n'existe pas sous Hugo)
//
// Idempotent : relancer le script ne change plus rien.

import fs from "node:fs";
import path from "node:path";

const WRITE = process.argv.includes("--write");
const HOST = /https?:\/\/gabriel\.landais\.org(\/[^)"'\s<]*)/g;
const CONTENT = "content";

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    e.isDirectory() ? walk(p, acc) : acc.push(p);
  }
  return acc;
}

/** Cherche dans le bundle de l'article une image correspondant au nom WordPress.
 *  WordPress suffixe les ré-uploads (`image1.jpg`) : on tente aussi le nom nu. */
function findLocal(dir, base) {
  const stripped = base.replace(/(\d)\.(jpg|jpeg|png|gif|pdf)$/i, ".$2");
  return [base, stripped].find((c) => fs.existsSync(path.join(dir, c)));
}

/** Pour une page « attachment » WP (/2015/10/alpes-2015/20150728_230317/),
 *  retrouve l'image du bundle dont le nom correspond au slug. */
function findLocalBySlug(dir, slug) {
  const want = slug.toLowerCase();
  return fs
    .readdirSync(dir)
    .find((f) => path.parse(f).name.toLowerCase() === want);
}

const stats = { post: 0, upload: 0, attachment: 0 };
const unresolved = [];
let touched = 0;

for (const file of walk(CONTENT).filter((f) => f.endsWith(".md"))) {
  const dir = path.dirname(file);
  const before = fs.readFileSync(file, "utf8");

  const after = before.replace(HOST, (full, url) => {
    // 1. lien vers un autre article (avec ou sans le segment jour)
    const post = url.match(/^\/(\d{4})\/(\d{2})\/(?:\d{2}\/)?([^/]+)\/?$/);
    if (post) {
      const [, year, month, slug] = post;
      if (fs.existsSync(path.join(CONTENT, "posts", year, month, slug, "index.md"))) {
        stats.post++;
        return `/${year}/${month}/${slug}/`;
      }
    }

    // 2. média WordPress (/wp-content/uploads/AAAA/MM/fichier.ext)
    if (url.startsWith("/wp-content/")) {
      const local = findLocal(dir, path.basename(url));
      if (local) {
        stats.upload++;
        return `./${local}`;
      }
      unresolved.push(`${file} :: ${url}`);
      return full;
    }

    // 3. page « attachment » WordPress (/AAAA/MM/slug-article/slug-image/)
    const attach = url.match(/^\/\d{4}\/\d{2}\/[^/]+\/([^/]+)\/?$/);
    if (attach) {
      const local = findLocalBySlug(dir, attach[1]);
      if (local) {
        stats.attachment++;
        return `./${local}`;
      }
    }

    unresolved.push(`${file} :: ${url}`);
    return full;
  });

  if (after !== before) {
    touched++;
    if (WRITE) fs.writeFileSync(file, after);
  }
}

const total = stats.post + stats.upload + stats.attachment;
console.log(`${WRITE ? "Réécrits" : "À réécrire"} : ${total} liens dans ${touched} fichiers`);
console.log(`  articles          : ${stats.post}`);
console.log(`  médias wp-content : ${stats.upload}`);
console.log(`  pages attachment  : ${stats.attachment}`);
if (unresolved.length) {
  console.log(`\nNon résolus (laissés en absolu) : ${unresolved.length}`);
  for (const u of unresolved) console.log(`  ${u}`);
}
if (!WRITE) console.log("\n(dry-run — relancer avec --write pour appliquer)");
