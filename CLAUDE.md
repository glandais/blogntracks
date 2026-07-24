# CLAUDE.md

Guide pour travailler sur ce dépôt avec Claude Code.

## Projet

Version **statique Hugo** du blog cyclisme WordPress `gabriel.landais.org`
(« Blog'n tracks », FR). Le contenu (Markdown + images) est versionné dans Git ;
le site est régénéré par Hugo et déployé sur le serveur nginx via GitHub Actions.
WordPress n'est plus la source de vérité une fois la bascule faite — on édite les `.md`.

## Commandes

```bash
# Prévisualiser (nécessite Hugo extended : https://gohugo.io/installation/)
hugo server -D                      # http://localhost:1313

# Build de production
hugo --minify --gc                  # sort dans ./public (gitignoré)

# Outils d'export/migration (Node ≥ 20)
npm install
node tools/wp-export.mjs            # (ré)importe les articles depuis l'API REST WP
node tools/wp-export.mjs --no-images
node tools/gpx-to-shortcode.mjs     # convertit les blocs WP GPX Maps → shortcode Leaflet (idempotent)
```

Après `git clone`, initialiser le thème : `git submodule update --init --recursive`.

## Structure

- `content/posts/AAAA/MM/slug/index.md` — 1 article = 1 page bundle (markdown + ses images + `gpx-track-*.json`).
- `content/a-propos.md`, `content/archives.md` — pages hors blog.
- `themes/PaperMod/` — thème (sous-module git, ne pas éditer ; surcharger via `layouts/`).
- `layouts/shortcodes/gpxmap.html` — carte Leaflet + profil d'altitude pour les traces GPS.
- `static/leaflet/` — Leaflet vendu en local (aucune dépendance CDN).
- `tools/` — scripts de migration Node (`.mjs`, ESM).
- `deploy/gabriel.landais.org-static.conf` — vhost nginx statique + redirections (versionné ;
  copie de celui installé dans `/etc/nginx/sites-available/`).
- `.github/workflows/deploy.yml` — build Hugo + `rsync` SSH vers le serveur.
- `hugo.toml` — config (permaliens, menu, pagination…).

## Conventions & points importants

- **Permaliens** : `[permalinks] posts = "/:year/:month/:slug/"` reproduit **à l'identique**
  les URLs WordPress. Ne pas les changer sans plan de redirections (SEO / liens existants).
- **`markup.goldmark.renderer.unsafe = true`** est requis : le contenu contient du HTML brut
  (iframes Strava). Ne pas désactiver.
- **Images** : stockées dans le bundle de chaque article (chemins relatifs `./`), pas dans `static/`.
- **Cartes GPX** : ne pas écrire de `<script wpgpxmaps>` à la main ; utiliser le shortcode
  `{{< gpxmap src="gpx-track-N.json" >}}`. Le JSON contient `{coords, dist, ele}`.
- **Déploiement** : push sur `main` → GitHub Actions build + `rsync --delete` vers
  `$DEPLOY_PATH`. Secrets requis : `SSH_PRIVATE_KEY`, `SSH_HOST`, `SSH_USER`, `DEPLOY_PATH`.
  Attention : `--delete` cible un **dossier dédié**.
- **Ne pas committer** : `public/`, `node_modules/`, `resources/_gen/` (déjà gitignorés).
- Le dépôt contient ~300 Mo de photos ; envisager **Git LFS** si besoin de l'alléger.

## Détails dans `README.md`

Procédure complète de migration, mise en place serveur (nginx, certbot, utilisateur de
déploiement) et fonctionnement des cartes GPX.
