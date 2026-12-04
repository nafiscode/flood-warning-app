// The flat whole-Earth pictures the opening flight falls back on, so the dive never opens on black
// (the owner, 4 Dec 2026). playIntro in lib/map.ts draws these under the live NASA globe tiles:
// they are one request each, cached by our own CDN, and they cover the whole world, so the globe is
// painted in the first frame and the sharper tiles fade in on top as they arrive.
//
// Why they are needed at all: NASA GIBS serves its tiles `no-store, no-cache, must-revalidate`, so
// a browser is forbidden to keep a copy and pre-loading them is thrown away (measured 4 Dec 2026).
//
//   earth.webp        day   - NASA Blue Marble Next Generation, the same picture as the globe tiles
//   earth-night.webp  night - NASA GIBS VIIRS Black Marble, the same night lights as the globe
//
// Both are Web Mercator (EPSG:3857) squares of the whole world, so they drop straight into a raster
// source as its single zoom-0 tile and line up with the globe tiles pixel for pixel. Run from the
// repo root: `node scripts/gen-intro-earth.mjs`.
//
// Served from the public tile bucket on R2, not from the app, like the approach pictures: keys are
// write-once, so a new picture needs a new date in INTRO_EARTH_VERSION (lib/map.ts) and the same
// date given here, e.g. `node scripts/gen-intro-earth.mjs 2027-01-15`. A second argument sets the
// size in pixels, which is part of the file name (and of INTRO_EARTH_PX in lib/map.ts).
import { mkdirSync, writeFileSync } from "node:fs";

import { chromium } from "playwright";

/** The whole world in Web Mercator metres: the exact extent of a zoom-0 tile. */
const EDGE = 20037508.342789244;
/*
 * 1024 square. The globe is drawn about 1000 px across on a phone, so this is roughly one picture
 * pixel per screen pixel - and, more to the point, it is quick: this picture's whole job is to be
 * on screen in the first frame, and a 2048 square cost about a second to fetch, decode and hand to
 * the graphics card, which is the very gap it was made to close (measured 4 Dec 2026). The size is
 * in the file name, so a different one is a new key and never an overwrite.
 */
const SIZE = Number(process.argv[3] ?? 1024);
const WMS = "https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi";

const box = `${-EDGE},${-EDGE},${EDGE},${EDGE}`;
const wms = (layer, time) =>
  `${WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${layer}&STYLES=&CRS=EPSG:3857` +
  `&BBOX=${box}&WIDTH=${SIZE}&HEIGHT=${SIZE}&FORMAT=image/jpeg&TIME=${time}`;

const SOURCES = {
  // The same two layers the globe's live tiles come from, so the handover is invisible.
  [`earth-${SIZE}.webp`]: wms("BlueMarble_NextGeneration", "2004-08-01"),
  [`earth-night-${SIZE}.webp`]: wms("VIIRS_Black_Marble", "2016-01-01"),
};

const VERSION = process.argv[2] ?? "2026-12-04"; // keep in step with INTRO_EARTH_VERSION in lib/map.ts
if (!/^\d{4}-\d{2}-\d{2}$/.test(VERSION))
  throw new Error(`version should be a date, got ${VERSION}`);
const OUT = `pipeline/out/intro/${VERSION}`;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();
try {
  for (const [name, url] of Object.entries(SOURCES)) {
    const res = await fetch(url);
    const jpeg = Buffer.from(await res.arrayBuffer());
    if (!res.ok || jpeg.length < 20000)
      throw new Error(`${name}: bad source (${res.status}, ${jpeg.length}b)`);
    // A data URL does not taint the canvas, so the pixels can be read back out as WebP.
    const dataIn = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    const webp = await page.evaluate(async (dataIn) => {
      const img = new Image();
      img.src = dataIn;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      // No feathering and no transparency: this one covers the whole world, edge to edge.
      return c.toDataURL("image/webp", 0.8);
    }, dataIn);
    const out = Buffer.from(webp.split(",")[1], "base64");
    writeFileSync(`${OUT}/${name}`, out);
    console.log(`wrote ${OUT}/${name}`, out.length, "bytes");
  }
} finally {
  await browser.close();
}

console.log("\nUpload to R2 (from pipeline/):");
for (const name of Object.keys(SOURCES))
  console.log(
    `  uv run python -m r2sync push out/intro/${VERSION}/${name} --bucket public --key assets/intro/${VERSION}/${name}`,
  );
