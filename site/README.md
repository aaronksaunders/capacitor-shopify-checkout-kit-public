# Docs site

Astro Starlight site for `capacitor-shopify-checkout-kit`. Most pages under `src/content/docs/` are generated from the plugin's `README.md`, `docs/GUIDE.md`, `packages/biometric-sign-in/README.md` and `CHANGELOG.md` by `scripts/gen.py`, so those stay the single source. Hand-written pages: `index.mdx` (landing), `getting-started/native-setup.md`, `reference/platform-support.md` `reference/error-codes.md` and `assistant/index.mdx` (the AI assistant preview, served at `/assistant/`; its screenshots are in `public/assistant/screens/`). `scripts/gen.py` also writes `src/data/meta.json` and `src/data/latest-release.md` for the landing page's badges and "What's new".

Mermaid diagrams in the guides are shown as pre-rendered SVGs from `public/diagrams/`, which are committed. After changing one, run `gen.py` with `mmdc` (`@mermaid-js/mermaid-cli`) on the PATH; see the header of `scripts/gen.py`.

Run locally, from the repository root:

```bash
python3 site/scripts/gen.py . site/src/content/docs
cd site && npm ci && npm run dev
```

Deploy: `.github/workflows/deploy-docs.yml` builds and deploys to GitHub Pages from the public repository (see "Docs site" in CONTRIBUTING.md). Live download and CI badges appear only when `PUBLIC_LIVE_BADGES=1`, which the workflow sets.

The site loads Google Analytics 4 (`G-ZYTT7CRTH8`, the inline script in `astro.config.mjs`) on every page, except on localhost.

`scripts/indexify.py` and `RELATIVE=1` are only for previews on hosts that do not serve `index.html` for a directory.
