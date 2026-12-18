# Pale Pages

A card-driven tower defense game drawn in black ink on old paper. Place tower, trap and modifier cards beside a winding path to stop creeping ink monsters from staining the book's spine, then spend ink drops on a branching upgrade tree.

**Play:** https://jacobo-creator.github.io/Pale-Pages/

## On a phone
Open the link in Safari (iPhone) or Chrome (Android), then **Share → Add to Home Screen** (Android: menu → **Add to Home screen** / **Install app**). It opens full screen in landscape and works offline after the first load. Progress is saved on the device.

## Files
Plain JavaScript and HTML canvas, no build step: `index.html`, `game.js`, `game.css`, plus the app manifest, icons and an offline cache (`sw.js`).

The game's source of truth lives in the private CUH Inventory extension repo (`game/`); this repo is the published copy. After changing the game, copy `game.js` and `game.css` here and bump `VERSION` in `sw.js` so installed phones pick up the update.
