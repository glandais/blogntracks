# Blog'n tracks — version statique (Hugo)

Migration du blog WordPress `gabriel.landais.org` vers un site **statique Hugo**,
contenu en **Markdown versionné dans Git**, déployé sur le serveur nginx via
**GitHub Actions**.

## Ce qui a déjà été fait

- ✅ **60 articles** exportés depuis l'API REST WordPress vers des page bundles Markdown
  (`content/posts/AAAA/MM/slug/index.md`) — permaliens **identiques** à WordPress.
- ✅ **141 images** rapatriées localement à côté de chaque article.
- ✅ Embeds **Strava** conservés (iframe en HTML brut).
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
├── deploy/nginx-blogntracks.conf     # vhost nginx statique + redirections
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

**Côté serveur** (une fois) :

```bash
sudo useradd -m -s /bin/bash deploy
sudo mkdir -p /var/www/blogntracks && sudo chown deploy: /var/www/blogntracks
# ajouter la clé publique de déploiement dans /home/deploy/.ssh/authorized_keys
sudo cp deploy/nginx-blogntracks.conf /etc/nginx/sites-available/blogntracks.conf
sudo ln -s /etc/nginx/sites-available/blogntracks.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
# HTTPS : sudo certbot --nginx -d gabriel.landais.org
```

**Bascule en douceur** : garder WordPress accessible (sous-domaine `old.` ou port
temporaire) le temps de valider, puis désactiver PHP/MySQL.

## Point d'attention restant : les cartes GPX

**14 articles** utilisaient le plugin *WP GPX Maps* (traces GPS interactives). Les
coordonnées sont **préservées** dans le Markdown (blocs `<script … wpgpxmaps …>`),
mais le rendu dépendait du plugin WordPress et **ne s'affichera pas** tel quel en statique.

Options :
1. **Shortcode Leaflet** (recommandé) — extraire les coordonnées et les afficher via
   une carte Leaflet autonome. *(À implémenter — un shortcode `layouts/shortcodes/gpxmap.html`
   + une passe de transformation dans `wp-export.mjs`.)*
2. Remplacer chaque carte par une **image statique** de la trace.
3. Lier vers l'activité **Strava** correspondante.

Articles concernés : `grep -rl wpgpxmaps content/posts`.

## Notes de migration

- Permaliens reproduits via `[permalinks] posts = "/:year/:month/:slug/"`.
- `markup.goldmark.renderer.unsafe = true` requis pour les iframes/HTML brut.
- Redirections des anciennes URLs WP (`/feed/`, `/wp-json/`, …) dans le vhost nginx.
- Commentaires : étaient déjà fermés sur WordPress → rien à recréer (sinon : Giscus/Utterances).
