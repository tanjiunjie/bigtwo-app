// Tests for the app version: the bridge's pure parts, and the built game page in jsdom with the
// bridge script run first, as the iPhone's web view does. The internet is switched off (every fetch
// fails) to check that Solo works offline.
//   NODE_PATH=<folder with jsdom> node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');

const APP = path.resolve(__dirname, '..');
const GAME = process.env.BIGTWO_DIR || path.join(APP, '..', 'bigtwo'); // the game's source folder (not in this repository)
const { skip, until, soloGame, tick } = require(path.join(GAME, 'tests', 'page-helpers.js'));
// like the game's openPage helper, but at the website's address, as the app's web view is
function openPage(html, extra) {
  const { JSDOM } = require('jsdom');
  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://bigtwo-cny.netlify.app/',
    beforeParse(w) {
      const st = w.setTimeout.bind(w), si = w.setInterval.bind(w);
      w.setTimeout = (f, ms, ...a) => st(f, Math.min(ms || 0, 2), ...a);
      w.setInterval = (f, ms, ...a) => si(f, Math.max(5, Math.min(ms || 0, 20)), ...a);
      w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
      w.HTMLElement.prototype.animate = function () { return { finished: Promise.resolve(), cancel() {}, onfinish: null }; };
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
      w.AudioContext = undefined; w.webkitAudioContext = undefined; w.speechSynthesis = undefined;
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      w.HTMLMediaElement.prototype.pause = () => {};
      w.scrollTo = () => {};
      w.addEventListener('error', e => errors.push(String(e.message || e.error)));
      w.localStorage.setItem('bigtwo-tutorial', 'done');
      if (extra) extra(w);
    }
  });
  dom.window.console.error = (...a) => errors.push(a.join(' '));
  return { dom, w: dom.window, $: id => dom.window.document.getElementById(id), errors };
}
const HTML = fs.readFileSync(path.join(APP, 'game', 'game.html'), 'utf8');
let B;
test.before(async () => { B = await import(path.join(APP, 'src', 'bridge.js')); });

const SUPA = 'https://dkbjsirnkhsrneoslqqd.supabase.co';

test('bridge: return address from Google sign-in', () => {
  const t = B.parseAuthReturn('bigtwo://auth#access_token=AAA&refresh_token=RRR&expires_in=3600&expires_at=2000000000&token_type=bearer');
  assert.deepStrictEqual(t, { access_token: 'AAA', refresh_token: 'RRR', expires_in: 3600, expires_at: 2000000000, token_type: 'bearer' });
  assert.match(B.parseAuthReturn('bigtwo://auth#error=access_denied&error_description=Nope').error, /Nope/);
  assert.ok(B.parseAuthReturn('https://evil.example/#access_token=a&refresh_token=b').error, 'only the app address is accepted');
  assert.ok(B.parseAuthReturn('bigtwo://auth#access_token=a').error, 'needs both tokens');
});

test('bridge: addresses', () => {
  assert.strictEqual(B.sessionKey(SUPA), 'sb-dkbjsirnkhsrneoslqqd-auth-token');
  const g = new URL(B.googleAuthUrl(SUPA));
  assert.strictEqual(g.origin + g.pathname, SUPA + '/auth/v1/authorize');
  assert.strictEqual(g.searchParams.get('provider'), 'google');
  assert.strictEqual(g.searchParams.get('redirect_to'), 'https://bigtwo-cny.netlify.app/app-auth.html');
  assert.strictEqual(B.pageForLink('bigtwo://room/ab12'), 'https://bigtwo-cny.netlify.app/?room=AB12');
  assert.strictEqual(B.pageForLink('https://bigtwo-cny.netlify.app/?room=MXY12Q&s=share'), 'https://bigtwo-cny.netlify.app/?room=MXY12Q');
  assert.strictEqual(B.pageForLink('bigtwo://'), null);
  assert.ok(B.staysInside('https://bigtwo-cny.netlify.app/?room=ABCD'));
  assert.ok(B.staysInside('about:blank'));
  assert.ok(!B.staysInside('https://bigtwo-cny.netlify.app/privacy'));
  assert.ok(!B.staysInside('https://accounts.google.com/'));
  assert.ok(!B.staysInside('mailto:a@b.c'));
  const s = B.sessionFrom({ access_token: 'a', refresh_token: 'r', expires_in: 60 }, { id: 'u' });
  assert.strictEqual(s.user.id, 'u'); assert.ok(s.expires_at > Date.now() / 1000);
});

test('page: nothing loads from the internet', () => {
  const outside = [...HTML.matchAll(/<(?:script|link|img|iframe)[^>]+(?:src|href)="(https?:[^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(outside, []);
  assert.ok(!/fonts\.googleapis/.test(HTML), 'Google Fonts link removed');
  assert.ok(!/<p class="small">If you opened this link/.test(HTML), 'Safari notes removed from the screens');
  assert.ok(/window\.BIGTWO_APP = true/.test(HTML));
});

// the page in jsdom, at the website's address (as the app's baseUrl does), offline, with the bridge first
function openApp(opts) {
  const o = opts || {};
  const sent = [];
  const p = openPage(HTML.replace(/<script src="https:[^"]*"><\/script>/g, ''), w => {
    // jsdom's address is set by openPage; the app loads at the website's address
    w.fetch = () => Promise.reject(new TypeError('offline'));
    w.ReactNativeWebView = { postMessage: s => sent.push(JSON.parse(s)) };
    if (o.before) o.before(w);
    w.eval(B.injectBefore({ platform: o.platform || 'ios', pending: o.pending || null }));
  });
  p.sent = sent;
  p.reply = (id, ok, err) => p.w.__bigtwoReply(id, ok, err);
  return p;
}

test('app page: starts offline with no errors, and Solo plays', { skip }, async () => {
  const p = openApp();
  await soloGame(p);
  await tick(50);
  assert.strictEqual(p.$('hand').children.length, 13);
  assert.deepStrictEqual(p.errors.filter(e => !/offline|Failed to fetch|fetch/i.test(e)), []);
  assert.ok(p.sent.some(m => m.t === 'ready'), 'the page tells the app it started');
  p.dom.window.close();
});

test('app page: sign-in goes to the phone, not to Google inside the page', { skip }, async () => {
  const p = openApp();
  await until(() => p.$('home').classList.contains('show'), 3000, 'home');
  assert.strictEqual(p.w.BigTwoAuth.appleReady, true, 'Apple button on for iPhone');
  assert.strictEqual(p.$('profApple').hidden, false, 'Sign in with Apple is shown');
  p.$('profApple').click();
  await until(() => p.sent.some(m => m.t === 'signIn'), 2000, 'apple message');
  const a = p.sent.find(m => m.t === 'signIn');
  assert.strictEqual(a.provider, 'apple');
  p.reply(a.id, { cancelled: true });
  await tick(20);
  // Google: the button waits, then frees itself when the sheet is closed
  p.$('setIn').click();
  await until(() => p.sent.filter(m => m.t === 'signIn').length === 2, 2000, 'google message');
  const g = p.sent.filter(m => m.t === 'signIn')[1];
  assert.strictEqual(g.provider, 'google');
  assert.ok(p.$('setIn').disabled, 'button waits while the sheet is open');
  p.reply(g.id, { cancelled: true });
  await until(() => !p.$('setIn').disabled, 2000, 'button freed');
  p.dom.window.close();
});

test('app page: Android build hides Sign in with Apple', { skip }, async () => {
  const p = openApp({ platform: 'android' });
  await until(() => p.$('home').classList.contains('show'), 3000, 'home');
  assert.strictEqual(p.w.BigTwoAuth.appleReady, false);
  assert.strictEqual(p.$('profApple').hidden, true);
  p.dom.window.close();
});

test('app page: a session from the phone is in storage before the game starts', { skip }, async () => {
  const user = { id: '11111111-2222-3333-4444-555555555555', email: 'player@example.com', aud: 'authenticated', role: 'authenticated', app_metadata: { provider: 'apple' }, user_metadata: {} };
  const session = B.sessionFrom({ access_token: 'x.y.z', refresh_token: 'r', expires_in: 3600 }, user);
  const key = B.sessionKey(SUPA);
  const p = openApp({ pending: { key, session, note: JSON.stringify({ was: '', t: Date.now() }) } });
  assert.strictEqual(JSON.parse(p.w.localStorage.getItem(key)).user.id, user.id);
  assert.ok(p.w.sessionStorage.getItem('bigtwo-signin'), 'the "signed in as" note survives the reload');
  const u = await p.w.BigTwoAuth.user();
  assert.strictEqual(u && u.id, user.id, 'Supabase in the page picks the session up');
  p.dom.window.close();
});

test('app page: haptics, share sheet and outside links go to the phone', { skip }, async () => {
  const p = openApp();
  await until(() => p.$('home').classList.contains('show'), 3000, 'home');
  p.w.navigator.vibrate(12);
  assert.deepStrictEqual(p.sent.filter(m => m.t === 'haptic').pop(), { t: 'haptic', ms: 12 });
  const done = p.w.navigator.share({ title: 'T', text: 'Join', url: 'https://bigtwo-cny.netlify.app/?room=ABCD' });
  const sh = p.sent.filter(m => m.t === 'share').pop();
  assert.strictEqual(sh.url, 'https://bigtwo-cny.netlify.app/?room=ABCD');
  p.reply(sh.id, true); await done;
  assert.strictEqual(p.w.navigator.canShare({ files: [1] }), false, 'picture files fall back to text');
  const a = p.w.document.querySelector('a[href="/privacy"]');
  assert.ok(a, 'privacy link on the page');
  a.click();
  assert.deepStrictEqual(p.sent.filter(m => m.t === 'open').pop(), { t: 'open', url: 'https://bigtwo-cny.netlify.app/privacy' });
  p.dom.window.close();
});
