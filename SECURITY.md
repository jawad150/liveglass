# Security

LiveGlass runs on your own computer and only listens on `127.0.0.1`. It reads your Instagram data with a read-only token that you create yourself, stored in your local `.env` file.

## Reporting a vulnerability

Please report security issues privately through **[GitHub's private vulnerability reporting](https://github.com/jawad150/liveglass/security/advisories/new)** instead of opening a public issue. You'll get a reply within a few days.

## Keeping your token safe

- Never share `.env` or the `data/` folder.
- Never paste your token into an issue, a pull request or a chat.
- If you think your token leaked, remove the app's access under Meta Business settings, then generate a new token.
