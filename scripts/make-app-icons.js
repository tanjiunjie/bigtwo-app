// Draws the app icon (1024 x 1024, no transparency, as Apple asks) and the splash picture,
// with the same drawing code as the website's icons (bigtwo/scripts/make-icons.js, only read here).
//   NODE_PATH=<folder with @napi-rs/canvas> node scripts/make-app-icons.js [bigtwo folder]
// Needs @napi-rs/canvas. Fonts come from this app's fonts/ folder (open fonts).
const fs = require('fs'), path = require('path'), vm = require('vm');
const APP = path.resolve(__dirname, '..');
const GAME = path.resolve(process.argv[2] || path.join(APP, '..', 'bigtwo'));
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

const fontDir = path.join(APP, 'game', 'icon-fonts');
fs.mkdirSync(fontDir, { recursive: true });
// make-icons.js wants ms.ttf (Ma Shan Zheng) and Fredoka-700.ttf in one folder
fs.copyFileSync(path.join(APP, 'fonts', 'MaShanZheng.ttf'), path.join(fontDir, 'ms.ttf'));
const fred = path.join(GAME, 'teaser', 'fonts', 'Fredoka-700.ttf');
if (fs.existsSync(fred)) fs.copyFileSync(fred, path.join(fontDir, 'Fredoka-700.ttf'));

// run the website's icon code without its last part (which writes into the website folder) and take icon()
let src = fs.readFileSync(path.join(GAME, 'scripts', 'make-icons.js'), 'utf8');
const cut = src.lastIndexOf('(async () => {');
if (cut < 0) throw new Error('make-icons.js changed: no closing block found');
src = src.slice(0, cut) + '\nmodule.exports = { icon };\n';
const mod = { exports: {} };
vm.runInThisContext('(function (require, module, __dirname, process) {' + src + '\n})', { filename: 'make-icons.js' })(
  require, mod, path.join(GAME, 'scripts'), { argv: ['node', 'make-icons.js', fontDir] });
const { icon } = mod.exports;

// Apple: 1024 x 1024 PNG with no alpha channel. Draw onto a solid background to be sure.
function solid(buf, size, bg) {
  const c = createCanvas(size, size), x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, size, size);
  const img = new (require('@napi-rs/canvas').Image)(); img.src = buf; x.drawImage(img, 0, 0, size, size);
  return c;
}
const out = path.join(APP, 'assets');
const ic = solid(icon(1024), 1024, '#7a0f14');
fs.writeFileSync(path.join(out, 'icon.png'), ic.toBuffer('image/png'));
// the canvas always saves an alpha channel; Apple wants none, so save it again as plain RGB (needs Pillow)
require('child_process').execFileSync(process.env.FONT_PYTHON || 'python3', ['-c',
  "import sys; from PIL import Image; Image.open(sys.argv[1]).convert('RGB').save(sys.argv[1])", path.join(out, 'icon.png')]);
// splash: the icon art, centred on the game's dark red (app.json puts it on #3d050a)
fs.writeFileSync(path.join(out, 'splash-icon.png'), icon(1024));
console.log('drew assets/icon.png and assets/splash-icon.png');
