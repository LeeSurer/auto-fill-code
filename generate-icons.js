// Run with: node generate-icons.js
// Generates simple PNG icons using Canvas API (Node.js with canvas package)
// If you don't want to install canvas, just use any 16x16, 48x48, 128x128 PNG images
// and place them in the icons/ folder.

const { createCanvas } = require('canvas');
const fs = require('fs');
const path = require('path');

const iconsDir = path.join(__dirname, 'icons');
if (!fs.existsSync(iconsDir)) fs.mkdirSync(iconsDir);

function makeIcon(size) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');

  // Background
  ctx.fillStyle = '#4f80ff';
  ctx.beginPath();
  ctx.roundRect(0, 0, size, size, size * 0.18);
  ctx.fill();

  // Lock symbol
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${size * 0.55}px Arial`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('🔐', size / 2, size / 2);

  return canvas.toBuffer('image/png');
}

[16, 48, 128].forEach((size) => {
  const buf = makeIcon(size);
  fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), buf);
  console.log(`Created icon${size}.png`);
});
