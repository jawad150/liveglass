<div align="center">

<a href="https://jawad150.github.io/liveglass/"><img src="docs/assets/social-preview.png" alt="LiveGlass, a real-time Instagram analytics dashboard with a live follower counter" width="100%"></a>

# LiveGlass

### Your Instagram, live. A cinematic real-time analytics dashboard for creators.

A live follower counter, Reels launch tracking, a viral radar and animated desktop alerts for every like, share and save.<br>
It refreshes every 5 seconds, runs on your own computer, uses the official Instagram Graph API and has **zero dependencies**.

[![Live demo](https://img.shields.io/badge/live_demo-open-cdb48a?style=for-the-badge&labelColor=0b0b0d)](https://jawad150.github.io/liveglass/)
[![MIT License](https://img.shields.io/badge/license-MIT-cdb48a?style=for-the-badge&labelColor=0b0b0d)](LICENSE)
[![Node 18+](https://img.shields.io/badge/node-18%2B-cdb48a?style=for-the-badge&labelColor=0b0b0d)](https://nodejs.org)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-cdb48a?style=for-the-badge&labelColor=0b0b0d)](package.json)
[![GitHub stars](https://img.shields.io/github/stars/jawad150/liveglass?style=for-the-badge&color=cdb48a&labelColor=0b0b0d)](https://github.com/jawad150/liveglass/stargazers)

**[Try the live demo](https://jawad150.github.io/liveglass/)** · [Quick start](#quick-start) · [Features](#features) · [Connect Instagram](#connect-your-instagram) · [FAQ](#faq)

<img src="docs/assets/demo.gif" alt="LiveGlass dashboard updating live: follower counter rolling, notifications sliding in, Launch Control tracking a new Reel" width="100%">

<sub>Recorded from the <a href="https://jawad150.github.io/liveglass/">live demo</a> with simulated numbers · <a href="docs/assets/demo.mp4">Watch in HD (MP4)</a></sub>

</div>

## Why LiveGlass?

Instagram's own insights refresh slowly, round your numbers and hide them three taps deep. LiveGlass puts everything on one screen and keeps it moving:

- **Exact numbers, every 5 seconds.** Followers, likes and comments update in real time. Views, reach and shares appear the moment Instagram publishes them.
- **Know in minutes if a Reel is taking off.** Launch Control and the viral radar compare every new post with your own typical launch.
- **Never miss a moment.** Animated glass popups appear on your desktop over any app, with the post thumbnail, for likes, comments, shares, saves, reposts, new followers and milestones.
- **Private by design.** It runs on your machine. Your token and history never leave your computer. No SaaS, no account, no tracking.
- **Free and open source.** MIT licensed, no paywall, no limits.

## Features

<table>
<tr>
<td width="50%" valign="top">

### Live overview
A rolling follower counter with +/− floaters, a 24-hour follower line, views split by followers and non-followers, and KPI cards with comparison against the previous period. Switch every panel between **Today / 7 days / 30 days**.

</td>
<td width="50%"><img src="docs/assets/dashboard.png" alt="Live follower counter and Instagram KPI overview"></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/launch-control.png" alt="Launch Control tracking the first hours of a new Reel"></td>
<td width="50%" valign="top">

### Launch Control
When you post, a live panel tracks the first 48 hours: a T+ timecode, views per minute, milestone chips (100 → 250 → 500 → 1K …) with the time each was reached, an ETA for the next one, and a **projected 24-hour total** that learns from your own past launches. The curve is drawn against **your typical launch**.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Post deep-dive
Click any post to see every metric against your median post, engagement, save and share rates, and the view curve since tracking started.

</td>
<td width="50%"><img src="docs/assets/deep-dive.png" alt="Instagram post deep-dive with view curve and engagement rates"></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/notifications.png" alt="Notification panel with likes, shares, saves and new followers"></td>
<td width="50%" valign="top">

### Notifications panel
Every like, comment, share, save, repost, new follower, milestone and viral alert, each with the post's thumbnail, in a glass side panel. They're saved, so you also see what happened while the dashboard was closed. Filter by kind and choose which ones alert you.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Cinematic desktop popups (Windows)
Animated glass cards slide in at the bottom-right of your screen with a soft glow bloom, a light flare sweep, the post thumbnail and an optional chime. They show over any app without taking focus. Viral alerts and milestones get a stronger glow.

**Quiet hours and game mode** hold popups while a full-screen game, video or presentation runs, during your quiet hours and while the screen is locked. Afterwards you get one *"While you were playing"* summary.

</td>
<td width="50%"><img src="docs/assets/desktop-popup.png" alt="Animated Windows desktop notification for a new Instagram like"></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/recap-story.png" alt="Daily recap exported as a 1080x1920 Instagram Story image"></td>
<td width="50%" valign="top">

### Daily recap and Story image
A cinematic summary of your day: new followers, views, reach, interactions and your top post. **Download story image** saves a 1080×1920 PNG, ready to post to your Instagram Story.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Content insights
- **Viral radar**: how fast each post gains views right now compared with your usual pace, flagged *Rising* or *Viral*
- **Topics that work**: caption words, phrases and hashtags ranked by the views of the posts that use them
- **Best time to post**: a day × hour heatmap built from your own posts
- **Follower conversion**: follows per 1,000 views, per day
- **Audience**: countries, cities, age and gender for followers, engaged and reached accounts

</td>
<td width="50%"><img src="docs/assets/insights.png" alt="Viral radar, best time to post heatmap and top topics"></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/counter-mode.png" alt="Full-screen live follower counter for streams"></td>
<td width="50%" valign="top">

### Counter mode
Press **F** for a full-screen live follower counter, made for streams, screen recordings and a second monitor.

</td>
</tr>
</table>

**Also included:** records and streaks (best day ever, posts passing 10K / 25K / 50K / 100K views, daily growth streaks), a follower goal ring with ETA and confetti, a live activity feed, top content ranked by any metric, a table view for every chart, your own brand name in the top bar, and automatic quota protection that slows refreshing down when Instagram's rate limit gets close.

## Quick start

You need [Node.js 18 or newer](https://nodejs.org). Nothing else to install.

```bash
git clone https://github.com/jawad150/liveglass.git
cd liveglass
node server.js
```

Open **<http://localhost:4747>**. Without a token LiveGlass runs in **demo mode** with simulated numbers, so you can look around first.

On Windows you can also double-click **`start.bat`**.

## Connect your Instagram

You need a **Creator** or **Business** Instagram account (free to switch in the Instagram app under *Settings → Account type and tools*) and a read-only access token from Meta. It takes about 10 minutes, once.

1. **Create a Meta app.** Go to [developers.facebook.com/apps](https://developers.facebook.com/apps), click **Create app** and pick the use case **Manage messaging & content on Instagram**.
2. **Add the permissions** `instagram_basic` and `instagram_manage_insights` under **Use cases → Customize → Permissions and features**. Both are read-only.
3. **Connect a business portfolio** when the app asks for one. You can create a free one.
4. **Create a login configuration.** Go to **Facebook Login for Business → Configurations → Create configuration** and choose: *General*, **System-user access token**, expiration **Never**, asset **Instagram accounts**, with the two permissions above.
5. **Add your account as a tester.** Under **App roles → Roles → Add people → Instagram Tester**, enter your username, then accept the invite on Instagram at *instagram.com/accounts/manage_access → Tester invites*.
6. **Generate the token.** On the app's **API setup with Unified login** page, check your configuration is selected, then click **Generate token** next to your account. It starts with `EAA`. Copy the Instagram account ID shown next to it, too.
7. **Paste both into `.env`.** Copy `.env.example` to `.env` and fill in:

   ```ini
   IG_ACCESS_TOKEN=EAA...your token...
   IG_USER_ID=1784...your account id...
   ```

LiveGlass notices the change and switches to your real numbers within seconds, with no restart. A system-user token set to *Never* doesn't expire. Older `IG…` Instagram Login tokens also work and are renewed automatically.

## Desktop notifications

On **Windows**, LiveGlass shows its own animated popups (or standard Windows notifications, if you prefer) even when the browser is closed. Open **Alert settings** in the bell panel to pick the style, the kinds of alerts, the chime, quiet hours and the daily recap time, or to send a test.

To keep alerts running all the time, start LiveGlass hidden with Windows:

| File | What it does |
|---|---|
| `autostart-on.bat` | Starts LiveGlass hidden every time you log in |
| `autostart-off.bat` | Removes the auto-start shortcut |
| `stop.bat` | Stops the background copy |

On **macOS and Linux** the dashboard works fully, and alerts use your browser's notifications instead.

## Configuration

All settings live in `.env`. Changes apply live.

| Setting | Default | Meaning |
|---|---|---|
| `IG_ACCESS_TOKEN` | empty | Your token. Empty means demo mode. |
| `IG_USER_ID` | empty | Your Instagram account ID. Required for `EAA…` tokens. |
| `BRAND_NAME` | `LiveGlass` | Your name in the top bar, popups and recap images |
| `BRAND_TAGLINE` | `Instagram · Live Studio` | The line under it |
| `POLL_SECONDS` | `5` | How often to refresh |
| `DEMO_MODE` | `auto` | `auto` uses demo only without a token, `on` always, `off` never |
| `MEDIA_LIMIT` | `30` | How many recent posts to track |
| `IG_API_HOST` | `auto` | Picked from the token: `IG…` uses graph.instagram.com, `EAA…` uses graph.facebook.com |
| `IG_API_VERSION` | `v24.0` | Meta Graph API version |
| `PORT` | `4747` | Local port |

## What is live and what lags

| Number | How fresh |
|---|---|
| Followers, following, posts | Real time (every 5 s) |
| Likes and comments | Real time |
| Views, reach, shares, saves, reposts | As soon as Instagram publishes them, usually within minutes |
| Daily new followers, audience | Published by Instagram a few times a day. Needs 100+ followers. |
| Stories | While the story is live (24 h) |

## FAQ

<details>
<summary><b>Is it safe? Can it get my account banned?</b></summary>

LiveGlass only uses Meta's **official Instagram Graph API** with a read-only token you create yourself. It never asks for your password, never scrapes and cannot post, delete or change anything.
</details>

<details>
<summary><b>Does it work with a personal Instagram account?</b></summary>

No. The Graph API only serves **Creator** and **Business** accounts. Switching is free and takes a few seconds in the Instagram app.
</details>

<details>
<summary><b>Does it work on macOS or Linux?</b></summary>

Yes. The dashboard runs anywhere Node.js runs. The animated desktop popups are Windows-only; on other systems you get browser notifications.
</details>

<details>
<summary><b>Can I track more than one account?</b></summary>

Run a second copy in another folder with its own `.env` and a different `PORT`.
</details>

<details>
<summary><b>Will I hit Instagram's rate limits?</b></summary>

LiveGlass watches Meta's usage headers and slows down by itself when the limit gets close, then speeds back up.
</details>

<details>
<summary><b>Where is my data stored?</b></summary>

In the local `data/` folder: your follower history, notifications and post samples. Nothing is sent anywhere except to Instagram's API.
</details>

## Privacy and security

- The server only listens on `127.0.0.1`, so other devices on your network cannot open it.
- Your token stays in `.env` on your computer. Treat it like a password and never share `.env` or `data/`.
- No analytics, no telemetry, no third-party services.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Built with

Plain **Node.js** (no npm packages), Server-Sent Events, hand-written SVG charts, and WPF through PowerShell for the Windows popups. Fonts: Bodoni Moda, Cinzel and Manrope.

## Contributing

Ideas, bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). If LiveGlass helps you grow, **[give it a star](https://github.com/jawad150/liveglass/stargazers)** so other creators can find it.

## Star history

<a href="https://star-history.com/#jawad150/liveglass&Date">
  <img src="https://api.star-history.com/svg?repos=jawad150/liveglass&type=Date&theme=dark" alt="LiveGlass star history" width="600">
</a>

## License

[MIT](LICENSE). Not affiliated with, endorsed by or sponsored by Instagram or Meta. Instagram is a trademark of Meta Platforms, Inc.
