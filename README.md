# Big Two 锄大地 (iPhone app)

The phone app version of Big Two, the four-player card game, with a Chinese New Year look.
The whole game page ships inside the app, so Solo against computer players works with no internet.
Online play uses the same game server as the website, https://bigtwo-cny.netlify.app.

Built with [Expo](https://expo.dev) (SDK 58) and React Native.

## Files
- `App.js`: the app: one full-screen web view with the game page, plus sign-in (Apple and Google),
  the share sheet, haptics and room links (`bigtwo://room/CODE`).
- `src/gameHtml.js`: the game page, made by `scripts/build-game.js` from the game's source. Don't edit by hand.
- `src/bridge.js`: how the game page and the phone talk to each other.
- `hosting/app-auth.html`: the page on the website that hands a Google sign-in back to the app.
- `scripts/make-app-icons.js`: the app icon and splash picture.
- `fonts/`: Fredoka and Ma Shan Zheng, both under the SIL Open Font License (`fonts/OFL*.txt`).

The music and sound effects are made in code by the game itself; there are no recordings.

## Privacy
See https://bigtwo-cny.netlify.app/privacy. The only key in this code is Supabase's public key,
which is meant to be public; the database only lets players reach their own data.
