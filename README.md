# DEFIO website

https://defioapp.com is the home page, Google Play download, iPhone waitlist, feedback form and
legal pages for DEFIO by SenghaniLabs. Served by GitHub Pages from this repo; the domain
is set by the `CNAME` file (DNS at Cloudflare, records "DNS only").

- `index.html`: home page. `home.js` runs the week demo, the four screens, the film and
  the price switch; on iPhones it turns the download buttons into the waitlist
- `get/`: the short link defioapp.com/get, also behind the QR code: Android and computers
  go to Google Play, iPhones to the waitlist. When the Play link changes, change it here
  and in `index.html`
- `feedback.html`, `privacy.html`, `terms.html`: keep the last two in step with the app's
  `assets/legal/privacy.md` and `terms.md`
- `site.css`: every public page. `styles.css`: only the web app
- `app/`: DEFIO on the web (Premium)
- `shots/`: app pictures and the week in review film, all with sample data, made from the
  app's own `test/site_screens_test.dart`. `bowl.webp` is an Unsplash photo
  (photo-1512621776951-a57141f2eefd, Unsplash Licence)
- `og.png`: the picture shown when the link is shared
- `waitlist.js`, `feedback.js`: form scripts (Formspree); no inline scripts, because each
  page has a Content-Security-Policy
- Bump the `?v=` on a stylesheet, script or picture after changing it.

## When Premium goes on sale
In `index.html`, the Premium card says "Subscriptions open soon". The wording to use
instead is in the comment above it. The first question under "Good questions" says the
same thing: change both.
