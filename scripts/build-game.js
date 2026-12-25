// Builds the game page that ships inside the iPhone app, from the game's own code.
//
//   node scripts/build-game.js [path to the bigtwo folder]
//
// The bigtwo folder (default ../bigtwo, next to this app folder) is only read, never changed.
// Run this again after every game change, then commit src/gameHtml.js: the app store
// build uses that committed file, so nothing here runs on Expo's servers.
//
// What is different from the website build:
// - everything is inside the page: the Supabase library and both fonts (Fredoka, and
//   Ma Shan Zheng cut down to the Chinese characters the game uses), so Solo works with no
//   internet and nothing loads from Netlify or Google Fonts;
// - Sign in with Apple is switched on in the page config (the app does the sign-in itself,
//   see src/bridge.js);
// - no space is kept for Netlify's corner badge, and the "open this link in Safari" notes are removed.
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');

const APP = path.resolve(__dirname, '..');
const GAME = path.resolve(process.argv[2] || process.env.BIGTWO_DIR || path.join(APP, '..', 'bigtwo'));
const OUT_HTML = path.join(APP, 'game', 'game.html');
const OUT_JS = path.join(APP, 'src', 'gameHtml.js');

function fail(msg) { console.error('build-game: ' + msg); process.exit(1); }
if (!fs.existsSync(path.join(GAME, 'build.js'))) fail('no build.js in ' + GAME);

const { buildPage } = require(path.join(GAME, 'build.js'));
const cfg = JSON.parse(fs.readFileSync(path.join(GAME, 'site', 'config.json'), 'utf8'));
if (!cfg.url || !cfg.anonKey) fail('site/config.json has no Supabase url or public key');

// 1. the online page, as for the website, but with the Apple button on and no website extras (no page: no link-preview tags)
let html = buildPage({ net: 'mp/net-supabase.js', supabase: { url: cfg.url, anonKey: cfg.anonKey, apple: true }, supabaseFile: 'supabase.js' });

const swap = (from, to, label) => {
  const n = html.split(from).length - 1;
  if (n !== 1) fail(`expected one "${label}" in the page, found ${n} (did the game page change?)`);
  html = html.replace(from, () => to);
};

// 2. the Supabase library goes inside the page
const lib = fs.readFileSync(path.join(GAME, 'site', 'supabase.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
swap('<script src="supabase.js"></script>', '<script>\n// ===== Supabase library (site/supabase.js) =====\n' + lib + '\n</script>', 'supabase.js script tag');

// 3. no Netlify corner badge in the app
swap('--foot:calc(54px + env(safe-area-inset-bottom));--side:190px', '--foot:env(safe-area-inset-bottom);--side:0px', 'Netlify badge spacing');

// 4. the "open it in Safari first" notes are about links opened inside other apps; not true in the app
const before = html.length;
html = html.replace(/<p class="small">If you opened this link inside another app[^<]*<\/p>/g, '');
if (html.length === before) console.warn('build-game: note: no "open it in Safari" notes found');

// 5. fonts inside the page
const cjk = [...new Set(html.match(/[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/g) || [])].join('');
const subsetFile = path.join(APP, 'game', 'mashanzheng-subset.woff2');
const textFile = path.join(APP, 'game', 'mashanzheng-chars.txt');
fs.writeFileSync(textFile, cjk + '锄大地恭喜发财新年快乐0123456789');
const py = process.env.FONT_PYTHON || 'python3';
try {
  cp.execFileSync(py, ['-m', 'fontTools.subset', path.join(APP, 'fonts', 'MaShanZheng.ttf'), '--text-file=' + textFile,
    '--flavor=woff2', '--output-file=' + subsetFile, '--layout-features=*'], { stdio: 'pipe' });
} catch (e) {
  if (!fs.existsSync(subsetFile)) fail('could not cut the Chinese font (needs: pip install fonttools brotli). ' + String(e.stderr || e.message).slice(0, 300));
  console.warn('build-game: fontTools not found, using the last cut of the Chinese font: ' + subsetFile);
}
const b64 = f => fs.readFileSync(f).toString('base64');
const fontCss = `<style>
/* fonts inside the app (SIL Open Font License: fonts/OFL.txt) */
@font-face{font-family:'Fredoka';font-style:normal;font-weight:300 700;font-display:swap;src:url(data:font/woff2;base64,${b64(path.join(APP, 'fonts', 'Fredoka-latin.woff2'))}) format('woff2')}
@font-face{font-family:'Ma Shan Zheng';font-style:normal;font-weight:400;font-display:swap;src:url(data:font/woff2;base64,${b64(subsetFile)}) format('woff2')}
</style>`;
const gf = /<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">\s*<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin>\s*<link href="https:\/\/fonts\.googleapis\.com\/css2[^"]*" rel="stylesheet">/;
if (!gf.test(html)) fail('could not find the Google Fonts links in the page');
html = html.replace(gf, () => fontCss);

// 6. tell the page it is inside the app (the app's bridge also sets this before the page runs)
swap('<head>', '<head>\n<script>window.BIGTWO_APP = true;</script>', '<head>');

// nothing may still load from the internet except the game server
const outside = [...html.matchAll(/<(?:script|link|img)[^>]+(?:src|href)="(https?:[^"]+)"/g)].map(m => m[1]);
if (outside.length) fail('the page still loads files from the internet: ' + outside.join(', '));

fs.mkdirSync(path.dirname(OUT_HTML), { recursive: true });
fs.writeFileSync(OUT_HTML, html);
const hash = crypto.createHash('sha256').update(html).digest('hex').slice(0, 10);
fs.writeFileSync(OUT_JS, '// Made by scripts/build-game.js from the bigtwo folder. Do not edit by hand.\n' +
  `// Game page ${hash}, built ${new Date().toISOString()}\n` +
  'export const GAME_VERSION = ' + JSON.stringify(hash) + ';\n' +
  'export const SUPABASE_URL = ' + JSON.stringify(cfg.url) + ';\n' +
  'export const SUPABASE_ANON_KEY = ' + JSON.stringify(cfg.anonKey) + ';\n' +
  'export default ' + JSON.stringify(html) + ';\n');
console.log(`build-game: ${path.relative(APP, OUT_JS)} (${(html.length / 1024).toFixed(0)} KB, page ${hash}, ${cjk.length} Chinese characters in the font)`);
