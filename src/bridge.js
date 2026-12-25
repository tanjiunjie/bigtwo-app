// The link between the game page (inside the WebView) and the phone.
// Kept free of React Native so it can be tested with plain Node (tests/bridge.test.js).
//
// The page asks the phone for five things, as JSON messages:
//   { t: 'signIn', id, provider: 'google' | 'apple', note }   sign in natively, then reload with the session
//   { t: 'share', id, title, text, url }                      the iPhone share sheet
//   { t: 'haptic', ms }                                       a tap you can feel (the page calls navigator.vibrate)
//   { t: 'open', url }                                        privacy, terms and mail links open outside the game
//   { t: 'ready', version }                                   the page has started (for the app's own log)
// The phone answers with window.__bigtwoReply(id, ok, error).

export const SITE = 'https://bigtwo-cny.netlify.app/';
// Google sends the player back here after sign-in; that page forwards the tokens to the app (hosting/app-auth.html).
// It must be live on the website before Google sign-in works in the app.
export const AUTH_RETURN_PAGE = SITE + 'app-auth.html';
export const APP_RETURN = 'bigtwo://auth';

// Supabase keeps the signed-in session in localStorage under this key (supabase-js v2: sb-<project ref>-auth-token).
export function sessionKey(supabaseUrl) {
  return 'sb-' + new URL(supabaseUrl).hostname.split('.')[0] + '-auth-token';
}

// Runs in the page before any game code. Everything the page needs from the phone goes through here.
export function injectBefore({ platform, pending }) {
  const P = JSON.stringify(pending || null), PLAT = JSON.stringify(platform || 'ios');
  return `(function () {
  'use strict';
  window.BIGTWO_APP = true;
  window.BIGTWO_PLATFORM = ${PLAT};
  var post = function (m) { try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} };
  var waiting = {}, next = 1;
  var ask = function (m) { return new Promise(function (res, rej) { var id = next++; waiting[id] = { res: res, rej: rej }; m.id = id; post(m); }); };
  window.__bigtwoReply = function (id, ok, err) {
    var w = waiting[id]; if (!w) return; delete waiting[id];
    if (ok) w.res(ok === true ? {} : ok); else w.rej(new Error(err || 'failed'));
  };
  // a session the phone just got from Google or Apple: Supabase reads it from here when the page starts
  var pending = ${P};
  if (pending) {
    try {
      if (pending.key && pending.session) localStorage.setItem(pending.key, JSON.stringify(pending.session));
      if (pending.note) sessionStorage.setItem('bigtwo-signin', pending.note);
    } catch (e) {}
  }
  // taps you can feel: the page already calls navigator.vibrate, which iPhones don't have
  try { navigator.vibrate = function (p) { post({ t: 'haptic', ms: Array.isArray(p) ? p[0] : p }); return true; }; } catch (e) {}
  // the iPhone share sheet (text and links; picture files fall back to text)
  try {
    navigator.share = function (d) { d = d || {}; return ask({ t: 'share', title: String(d.title || ''), text: String(d.text || ''), url: String(d.url || '') }); };
    navigator.canShare = function (d) { return !(d && d.files && d.files.length); };
  } catch (e) {}
  // links that leave the game (privacy, terms, mail) open outside it
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null; if (!a) return;
    var u; try { u = new URL(a.getAttribute('href'), location.href); } catch (x) { return; }
    if (u.origin === location.origin && u.pathname === location.pathname && !a.target) return; // same page
    e.preventDefault(); post({ t: 'open', url: u.href });
  }, true);
  // sign-in: the game's own code would send the page to Google, which Google blocks inside apps.
  // The phone signs in instead (Google in a secure Safari sheet, Apple with the system sheet).
  var auth;
  Object.defineProperty(window, 'BigTwoAuth', {
    configurable: true,
    get: function () { return auth; },
    set: function (a) {
      auth = a; if (!a) return;
      a.appleReady = window.BIGTWO_PLATFORM === 'ios';
      a.signIn = function (provider) {
        var note = null; try { note = sessionStorage.getItem('bigtwo-signin'); } catch (e) {}
        return ask({ t: 'signIn', provider: provider === 'apple' ? 'apple' : 'google', note: note }).then(function (r) {
          // cancelled Apple sheet: nothing to say. Cancelled Google sheet: the page's error path frees its buttons.
          if (r && r.cancelled && provider !== 'apple') throw new Error('cancelled');
          return r;
        });
      };
    }
  });
  addEventListener('load', function () { post({ t: 'ready', version: document.title }); });
})(); true;`;
}

// Google sign-in, through Supabase, in a secure Safari sheet; Supabase sends the tokens to AUTH_RETURN_PAGE.
export function googleAuthUrl(supabaseUrl) {
  const q = new URLSearchParams({ provider: 'google', redirect_to: AUTH_RETURN_PAGE, prompt: 'select_account' });
  return supabaseUrl.replace(/\/$/, '') + '/auth/v1/authorize?' + q.toString();
}

// bigtwo://auth#access_token=...&refresh_token=...  ->  { access_token, refresh_token, expires_in, expires_at, token_type } or { error }
export function parseAuthReturn(url) {
  if (!url || !url.startsWith(APP_RETURN)) return { error: 'unexpected return address' };
  const i = url.search(/[#?]/);
  const p = new URLSearchParams(i < 0 ? '' : url.slice(i + 1).replace(/^[#?]/, '').replace('#', '&'));
  if (p.get('error')) return { error: p.get('error_description') || p.get('error') };
  const access_token = p.get('access_token'), refresh_token = p.get('refresh_token');
  if (!access_token || !refresh_token) return { error: 'no session in the return address' };
  const expires_in = parseInt(p.get('expires_in') || '3600', 10);
  const expires_at = parseInt(p.get('expires_at') || '0', 10) || Math.floor(Date.now() / 1000) + expires_in;
  return { access_token, refresh_token, expires_in, expires_at, token_type: p.get('token_type') || 'bearer' };
}

// the session object supabase-js v2 keeps in localStorage
export function sessionFrom(tokens, user) {
  return { access_token: tokens.access_token, token_type: tokens.token_type || 'bearer', expires_in: tokens.expires_in,
    expires_at: tokens.expires_at || Math.floor(Date.now() / 1000) + (tokens.expires_in || 3600), refresh_token: tokens.refresh_token, user };
}

// Room links: bigtwo://room/ABCD, bigtwo://?room=ABCD or the website's ?room=ABCD link -> the page address to open
export function pageForLink(url) {
  if (!url) return null;
  const m = /(?:room[=/])([A-Za-z0-9]{4,8})(?![A-Za-z0-9])/.exec(url);
  return m ? SITE + '?room=' + m[1].toUpperCase() : null;
}

// Which page navigations stay inside the WebView: only the game page itself.
export function staysInside(url) {
  if (!url || url === 'about:blank' || url.startsWith('data:') || url.startsWith('blob:')) return true;
  try { const u = new URL(url), s = new URL(SITE); return u.origin === s.origin && u.pathname === s.pathname; } catch (e) { return false; }
}

// a short haptic for a card tap, a stronger one for anything longer
export const hapticKind = ms => (+ms || 0) > 25 ? 'medium' : 'light';
