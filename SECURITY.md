# Security Policy

## Threat model

regrok is a fully client-side static site. There is no backend, no database,
no accounts, no cookies, and no analytics. Consequences of that:

- **Log lines and patterns never leave the browser.** All matching runs in a
  Web Worker via WebAssembly (Oniguruma).
- **The browser enforces that.** The Content-Security-Policy in `index.html`
  has `connect-src 'self'`, so the page can't make requests to another site.
- **Nothing secret is stored.** `localStorage` holds only your settings. Your own
  patterns are kept there if you type them into the settings, not if you paste
  them with your logs.
- The main risks we defend against are **cross-site scripting** (all
  user-supplied strings are added to the page as text, never as HTML; a CSP meta tag
  restricts scripts and network calls to same-origin), **regex denial of service** (a watchdog terminates and restarts
  the worker if a pattern hangs), and **supply-chain
  tampering** (vendored assets are committed to the repo and reviewed).

## Supported versions

Only the latest deployed version (the tip of `main`) is supported. The
service worker updates clients automatically on their next online visit
after a release.

## Reporting a vulnerability

Please **do not open a public issue for security reports.** Instead:

- Use GitHub's private vulnerability reporting
  (*Security → Report a vulnerability* on the repository) — **preferred**;
  reports sent this way are triaged automatically, or
- Email **regrok.security.reports@gmail.com** with a description,
  reproduction steps, and impact.

You can expect an acknowledgment within 7 days. Fixes for confirmed issues
are released as fast as severity warrants; you'll be credited in the release
notes unless you prefer otherwise.

## Scope notes

- ReDoS against your **own** browser tab via a pattern you typed yourself is
  handled by the watchdog but is not considered a vulnerability.
- Issues requiring a compromised browser, extension, or machine are out of
  scope.
