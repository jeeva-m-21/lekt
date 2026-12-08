# Security policy

Please report vulnerabilities **privately** through
[GitHub Security Advisories](https://github.com/jeeva-m-21/lekt/security/advisories/new),
not as a public issue. I aim to acknowledge reports within a few days.

In scope: the API (`lekt.onrender.com`), the web app (`lekt.jeeva.website`), the Android app and
this repository — in particular the Google sign-in flow (`apps/api/app/routers/auth.py`), session
tokens and anything that could expose another user's saves or collections.

How the project protects itself: secrets live only in Render / Vercel / GitHub Actions settings
(never in the repo), OAuth redirect targets are allow-listed, OAuth `state` is a signed, expiring
token carrying the nonce, session tokens travel in the URL fragment, CodeQL scans every push and
Dependabot keeps dependencies current.
