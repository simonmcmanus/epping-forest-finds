#!/usr/bin/env node
"use strict";
// Renders native/resources/splash.svg into the PNG sources @capacitor/assets cuts the launch screen
// from. The app icon is not drawn here: scripts/generate-app-icon.py writes the oak-on-gold icon
// (the PWA's) into native/resources/ and the platform projects, and `npm run assets` runs it last.
const path = require("path");
const sharp = require("sharp");

const dir = path.join(__dirname, "..", "resources");

async function render() {
  for (const name of ["splash", "splash-dark"]) {
    await sharp(path.join(dir, "splash.svg")).resize(2732, 2732).png().toFile(path.join(dir, `${name}.png`));
  }
}

render().catch((error) => {
  console.error(error);
  process.exit(1);
});
