# Blog'n tracks — version statique (Hugo)

Migration du blog WordPress `gabriel.landais.org` vers un site **statique Hugo**,
contenu en **Markdown versionné dans Git**, déployé sur le serveur nginx via
**GitHub Actions**.

## Ce qui a déjà été fait

- ✅ **60 articles** exportés depuis l'API REST WordPress vers des page bundles Markdown
  (`content/posts/AAAA/MM/slug/index.md`) — permaliens **identiques** à WordPress.
- ✅ **141 images** rapatriées localement à côté de chaque article.
- ✅ Embeds **Strava** conservés (iframe en HTML brut).
- ✅ **Cartes GPX** (14 articles, 35 tracés) reconverties en cartes **Leaflet** interactives
  + profil d'altitude (voir plus bas).
- ✅ Thème **PaperMod** (sous-module git), config, menu, RSS, sitemap, recherche.
- ✅ Build vérifié : `hugo --minify` → 90 pages, les 60 URLs du sitemap WP répondent.
- ✅ Workflow GitHub Actions + config nginx + redirections fournis.

## Structure

```
.
├── content/
│   ├── posts/AAAA/MM/slug/index.md   # 1 article = 1 dossier (markdown + images)
│   ├── a-propos.md                   # page « À propos » (placeholder à compléter)
│   └── archives.md
├── themes/PaperMod/                  # sous-module git
├── tools/wp-export.mjs               # convertisseur WordPress → Markdown
├── deploy/gabriel.landais.org-static.conf  # vhost nginx statique + redirections (versionné)
├── .github/workflows/deploy.yml      # build Hugo + rsync vers le serveur
└── hugo.toml
```

## Prévisualiser en local

```bash
git clone --recurse-submodules <repo>
cd wordpress2static
# installer Hugo extended (https://gohugo.io/installation/)
hugo server -D
# → http://localhost:1313
```

## Re-générer / mettre à jour le contenu depuis WordPress

Tant que WordPress reste en ligne, on peut réexporter :

```bash
npm install
node tools/wp-export.mjs              # tout, avec images
node tools/wp-export.mjs --no-images  # markdown seul (images en URL absolue)
node tools/wp-export.mjs --limit 3    # test sur 3 articles
```

Une fois migré, on édite directement les `.md` — WordPress n'est plus la source.

## Déploiement (GitHub Actions → serveur nginx)

À chaque `git push` sur `main`, l'Action construit le site et le `rsync` sur le serveur.

**Secrets à définir** (repo → Settings → Secrets and variables → Actions) :

| Secret | Exemple | Rôle |
|---|---|---|
| `SSH_PRIVATE_KEY` | *(clé privée)* | Clé de déploiement **dédiée, non-root** |
| `SSH_HOST` | `gabriel.landais.org` | Hôte SSH |
| `SSH_USER` | `deploy` | Utilisateur de déploiement |
| `DEPLOY_PATH` | `/var/www/blogntracks` | Dossier cible **dédié** (⚠️ `rsync --delete`) |

**Côté serveur** — déjà provisionné sur l'hôte `gabriel.landais.org` :

- utilisateur `deploy` (login par clé), dossier cible `/var/www/blogntracks` (`deploy:deploy`),
- clé de déploiement dans `/home/deploy/.ssh/authorized_keys`,
- vhost statique installé dans `/etc/nginx/sites-available/gabriel.landais.org-static`
  (copie versionnée : `deploy/gabriel.landais.org-static.conf`), réutilisant le certificat
  Certbot existant. **Pas encore activé** — WordPress reste en production.

Pour reprovisionner sur un autre hôte : créer l'utilisateur `deploy` + le dossier cible,
installer sa clé publique, puis copier le vhost et `certbot --nginx -d gabriel.landais.org`.

**Bascule** (WordPress conservé en secours) — les commandes exactes (activation + rollback)
sont en commentaire en fin de `deploy/gabriel.landais.org-static.conf` :

```bash
sudo rm /etc/nginx/sites-enabled/gabriel.landais.org
sudo ln -s /etc/nginx/sites-available/gabriel.landais.org-static /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

## Cartes GPX (traces GPS) — Leaflet

Les **14 articles** qui utilisaient le plugin *WP GPX Maps* ont été reconvertis en
cartes **Leaflet** autonomes (35 tracés au total). Pipeline :

1. `tools/gpx-to-shortcode.mjs` lit chaque bloc `<script … wpgpxmaps({…})>`, en extrait
   les coordonnées (`mapData`), la distance (`graphDist`) et l'altitude (`graphEle`),
   écrit une ressource `gpx-track-N.json` dans le bundle de l'article, et remplace le
   script par `{{< gpxmap src="gpx-track-N.json" >}}`.
2. Le shortcode `layouts/shortcodes/gpxmap.html` affiche une carte Leaflet (tuiles
   OpenStreetMap) avec le tracé + marqueurs départ/arrivée, et un **profil d'altitude**
   en SVG sous la carte.

**Leaflet est vendu en local** (`static/leaflet/`) → site 100 % autonome, aucune
dépendance CDN. Seules les **tuiles cartographiques** sont chargées à l'affichage
depuis `tile.openstreetmap.org` (comportement normal ; respecter la
[usage policy](https://operations.osmfoundation.org/policies/tiles/), ou basculer
sur un autre fournisseur de tuiles en modifiant l'URL dans le shortcode).

Réexécutable après un nouvel export : `node tools/gpx-to-shortcode.mjs` (idempotent).

## Notes de migration

- Permaliens reproduits via `[permalinks] posts = "/:year/:month/:slug/"`.
- `markup.goldmark.renderer.unsafe = true` requis pour les iframes/HTML brut.
- Redirections des anciennes URLs WP (`/feed/`, `/wp-json/`, …) dans le vhost nginx.
- Commentaires : étaient déjà fermés sur WordPress → rien à recréer (sinon : Giscus/Utterances).
