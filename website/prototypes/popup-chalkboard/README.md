# Popup prototype

The approved design of the extension popup, in a browser window that you can click. Open `index.html`: it is one file and needs no server.

The panel at the side is not part of the popup. It changes the number of files, the state, the theme and the level names.

To change it, edit `page.html` or `script.js`, then run `node website/prototypes/popup-chalkboard/build.mjs`. The build takes the font, icons, version and changelog from `extension/`.

The website can show `index.html` in an `<iframe>`.
