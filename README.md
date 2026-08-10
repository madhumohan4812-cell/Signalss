# AI Trading Signal Terminal (DEMO)

Rule-based technical analysis terminal (EMA/RSI/MACD/VWAP/ATR, market structure,
scanner, signal history, paper trading, backtesting). **Data Mode: DEMO** — all
prices and signals are generated locally from a seeded synthetic model. There
is no live exchange or WebSocket connection; see `auditDataConnection()` in
`src/App.jsx` for the (real, non-cosmetic) check that keeps it that way.

## Run locally

```bash
npm install
npm run dev
```

## Production build

```bash
npm run build   # outputs static files to dist/
npm run preview # serve the production build locally to sanity-check it
```

## Deploy

`dist/` is a plain static site (HTML/CSS/JS, no server required). Deploy it to
any static host, e.g.:

- **Netlify / Vercel / Cloudflare Pages**: build command `npm run build`,
  publish directory `dist`.
- **GitHub Pages**: run `npm run build`, then publish the `dist/` folder
  (e.g. via `gh-pages` or a Pages-deploy Action). If hosting under a
  sub-path (`username.github.io/repo`), set `base: "/repo/"` in
  `vite.config.js`.
- **Any static file server / S3 / Nginx**: copy the contents of `dist/` to
  the web root.

No environment variables or API keys are required or used.
