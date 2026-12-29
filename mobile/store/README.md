# Store pages

- `listing.md` has the words, `forms.md` the form answers and blockers, `out/` the pictures.
- Remake every picture from `mobile/`: `node store/build.mjs` (about two minutes; needs Chrome and port 8293).
- Only one store: add `--only=google` or `--only=apple`. One sheet of everything: add `--contact=sheet.png`.
- Change words, order or screens in `pictures.mjs`, and the layout in `frames.css`. If a text in the app has moved, the build stops and names it.
- The pictures in `out/` show the app on 29 December 2026, with the new stint plan. Remake them when a screen changes, then look at every one.
- Google Play, Main store listing: `google/icon-512.png`, `google/feature-1024x500.jpg`, then `phone`, `tablet-7` and `tablet-10` in number order, with the alt text from `listing.md`.
- App Store Connect, version page: `iphone-6.9` (large), `iphone-6.3` (medium, the one Apple requires) and `ipad-13`, in number order.
- Before you upload, check the lock screen picture (3) against a real iPhone and a real Android phone.
