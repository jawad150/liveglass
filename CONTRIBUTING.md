# Contributing to LiveGlass

Thanks for helping. LiveGlass is small on purpose: plain Node.js with **zero npm dependencies** and a plain HTML/CSS/JS front end. Please keep it that way.

## Run it locally

```bash
git clone https://github.com/jawad150/liveglass.git
cd liveglass
node server.js        # demo mode until you add a token to .env
```

Open <http://localhost:4747>. To preview the static live demo (what GitHub Pages serves), open <http://localhost:4747/?demo>.

## Where things live

| Path | What it does |
|---|---|
| `server.js` | HTTP server, Server-Sent Events stream, settings API |
| `lib/instagram.js` | Instagram Graph API client |
| `lib/live.js` | Polling scheduler, viral radar, Launch Control, records, daily recap |
| `lib/notify.js` + `lib/popup-host.ps1` | Windows desktop popups and toasts, quiet hours, game mode |
| `public/demo-engine.js` | Simulated data, used by demo mode and the live demo website |
| `public/app.js`, `public/charts.js`, `public/styles.css` | The dashboard |

## Pull requests

- Run `npm run check` before you push.
- Test both demo mode and, if you can, a real account.
- Keep the visual language: dark, muted, liquid glass, no neon.
- One feature or fix per pull request, with a screenshot for anything visual.

## Never commit secrets

Your `.env` and `data/` folder hold your access token and your history. They are in `.gitignore`. Don't paste tokens into issues or pull requests.
