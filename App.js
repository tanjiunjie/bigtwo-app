// Big Two 锄大地: the iPhone app.
// The whole game page ships inside the app (src/gameHtml.js, built from the game's code by
// scripts/build-game.js), so Solo works with no internet. The page talks to the same game
// server as the website for online play. The app adds what a web page can't do well on an
// iPhone: Sign in with Apple and Google in system sheets, the share sheet, haptics, and
// opening room links.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Share, StatusBar, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import * as SplashScreen from 'expo-splash-screen';
import GAME_HTML, { SUPABASE_URL, SUPABASE_ANON_KEY } from './src/gameHtml';
import { SITE, APP_RETURN, injectBefore, googleAuthUrl, parseAuthReturn, sessionFrom, sessionKey, pageForLink, staysInside, hapticKind } from './src/bridge';

SplashScreen.preventAutoHideAsync().catch(() => {});

const BG = '#3d050a';

async function getUser(accessToken) {
  const r = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + accessToken } });
  if (!r.ok) throw new Error('Could not read the account (' + r.status + ')');
  return r.json();
}

// Google: Supabase's Google sign-in in a secure Safari sheet (Google doesn't allow sign-in inside an app's web view)
async function signInGoogle() {
  const res = await WebBrowser.openAuthSessionAsync(googleAuthUrl(SUPABASE_URL), APP_RETURN);
  if (res.type !== 'success') return { cancelled: true };
  const t = parseAuthReturn(res.url);
  if (t.error) throw new Error(t.error);
  return sessionFrom(t, await getUser(t.access_token));
}

// Apple: the system Sign in with Apple sheet, then Supabase swaps Apple's token for a game session.
// Needs the Apple provider switched on in Supabase with this app's bundle id (see README).
async function signInApple() {
  if (!(await AppleAuthentication.isAvailableAsync())) throw new Error('Sign in with Apple is not available on this phone');
  const raw = Crypto.randomUUID() + Crypto.randomUUID();
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw);
  let cred;
  try {
    cred = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce: hashed,
    });
  } catch (e) {
    if (e && e.code === 'ERR_REQUEST_CANCELED') return { cancelled: true };
    throw e;
  }
  if (!cred.identityToken) throw new Error('Apple sent no sign-in token');
  const r = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=id_token', {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'apple', id_token: cred.identityToken, nonce: raw }),
  });
  const s = await r.json().catch(() => ({}));
  if (!r.ok || !s.access_token) throw new Error(s.msg || s.error_description || 'Apple sign-in was not accepted by the game server');
  return sessionFrom(s, s.user || (await getUser(s.access_token)));
}

export default function App() {
  const web = useRef(null);
  // page: the address the game page believes it is at (room links add ?room=CODE); pending: a fresh sign-in to hand over
  const [page, setPage] = useState(SITE);
  const [pending, setPending] = useState(null);
  const [mount, setMount] = useState(0); // a new number loads the page again
  const busy = useRef(false);

  const reload = useCallback((nextPage, nextPending) => {
    if (nextPage) setPage(nextPage);
    setPending(nextPending || null);
    setMount(n => n + 1);
  }, []);

  // room links that open the app: bigtwo://room/ABCD
  const url = Linking.useURL();
  useEffect(() => { const p = pageForLink(url); if (p) reload(p); }, [url, reload]);

  const reply = (id, ok, err) => {
    if (!web.current || !id) return;
    web.current.injectJavaScript(`window.__bigtwoReply && window.__bigtwoReply(${JSON.stringify(id)}, ${JSON.stringify(ok)}, ${JSON.stringify(err || null)}); true;`);
  };

  const onMessage = async e => {
    let m; try { m = JSON.parse(e.nativeEvent.data); } catch (x) { return; }
    switch (m && m.t) {
      case 'ready': SplashScreen.hideAsync().catch(() => {}); setPending(null); break; // the session is in the page's storage now
      case 'haptic': Haptics.impactAsync(hapticKind(m.ms) === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {}); break;
      case 'open':
        if (/^mailto:/i.test(m.url)) Linking.openURL(m.url).catch(() => {});
        else if (/^https:\/\//i.test(m.url)) WebBrowser.openBrowserAsync(m.url).catch(() => {});
        break;
      case 'share':
        try {
          const message = [m.text, Platform.OS === 'ios' ? '' : m.url].filter(Boolean).join(' ');
          const r = await Share.share(Platform.OS === 'ios' ? { message, url: m.url || undefined, title: m.title } : { message, title: m.title });
          if (r.action === Share.dismissedAction) reply(m.id, false, 'AbortError'); else reply(m.id, true);
        } catch (x) { reply(m.id, false, String(x && x.message || x)); }
        break;
      case 'signIn': {
        if (busy.current) { reply(m.id, false, 'busy'); break; }
        busy.current = true;
        try {
          const s = m.provider === 'apple' ? await signInApple() : await signInGoogle();
          if (s.cancelled) { reply(m.id, { cancelled: true }); break; }
          // load the page again with the new session in its storage, so the game starts signed in
          reload(null, { key: sessionKey(SUPABASE_URL), session: s, note: m.note || null });
        } catch (x) {
          reply(m.id, false, String(x && x.message || x));
        } finally { busy.current = false; }
        break;
      }
    }
  };

  // a navigation away from the game page opens outside it; the page itself never reloads from the internet
  const onShouldStart = req => {
    if (staysInside(req.url)) return true;
    if (/^https:\/\//i.test(req.url)) WebBrowser.openBrowserAsync(req.url).catch(() => {});
    else if (/^mailto:/i.test(req.url)) Linking.openURL(req.url).catch(() => {});
    return false;
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={BG} />
      <WebView
        key={mount}
        ref={web}
        style={styles.web}
        originWhitelist={['*']}
        source={{ html: GAME_HTML, baseUrl: page }}
        injectedJavaScriptBeforeContentLoaded={injectBefore({ platform: Platform.OS, pending })}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={onShouldStart}
        onLoadEnd={() => SplashScreen.hideAsync().catch(() => {})}
        onContentProcessDidTerminate={() => reload()}
        onRenderProcessGone={() => reload()}
        javaScriptEnabled
        domStorageEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        allowsLinkPreview={false}
        allowsBackForwardNavigationGestures={false}
        bounces={false}
        overScrollMode="never"
        scrollEnabled={false}
        setBuiltInZoomControls={false}
        textZoom={100}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        keyboardDisplayRequiresUserAction={false}
        hideKeyboardAccessoryView
        setSupportMultipleWindows={false}
        webviewDebuggingEnabled={__DEV__}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },
  web: { flex: 1, backgroundColor: BG },
});
