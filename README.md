# Defio website

https://defioapp.com — beta download, waitlist, beta feedback form and privacy policy
for Defio by SenghaniLabs. Served by GitHub Pages from this repo; the domain is set
by the `CNAME` file (DNS at Cloudflare, records "DNS only").

- `index.html`: home page (Download Beta = Google Play testing link, waitlist)
- `feedback.html`: beta feedback form
- `privacy.html`: privacy policy (keep in step with the app's `assets/legal/privacy.md`)
- `terms.html`: terms of use (from the app repo's `docs/TERMS_DRAFT.md`)
- `waitlist.js`, `feedback.js`: form scripts (Formspree); no inline scripts, because
  each page has a Content-Security-Policy
- Bump the `?v=` on `styles.css` or a script after changing it.
