# bookone-website

The public website, bookone.lk. Static pages, no packages, no database, no secrets.

| Command | What it does |
|---|---|
| `npm run dev` | Preview at http://localhost:4321, with the production security headers |
| `npm run build` | Build a preview into `dist/` |
| `npm run release` | Build for the public. Stops while anything in `openItems()` is unfinished |
| `npm test` | Links, claims, headers and prices |

Prices, contact details and the launch switch are in `site.config.mjs`. Words are in `src/pages/`.
Positioning and the list of what may be claimed: `docs/WEBSITE_PLAN.md` in the BookOne repository.

Cloudflare Pages: build command `npm run release`, output folder `dist`, Node 22.
