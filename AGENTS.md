# Repository Guidelines

## Stack
Plain **HTML5 + jQuery + standard CSS**. No framework, bundler, preprocessor, package manager or build step: the repository root *is* the deployable site. Do not add npm packages, CSS frameworks, or transpiled languages.

## Project Structure & Module Organization
- `index.html` holds all static markup (navbar buttons, connect form, native `<dialog>` modals) and loads the scripts with classic `<script>` tags (no ES modules, so it also works from `file://`). Script order matters; it is listed at the bottom of the file.
- `css/style.css` is the only stylesheet.
- `js/jquery.min.js` is the vendored jQuery (3.7.1).
- `js/obs-client.js` is a small obs-websocket v5 client built on the native `WebSocket` API, and exposes shared helpers as `window.ObsWeb` (`obs`, `sendCommand`, `parseObsConnectionDetails`, `listeners`, ...).  The OBS password handshake uses the built-in `crypto.subtle` when available (https/localhost) and falls back to a bundled plain-JS SHA-256 on plain http.
- `js/diagnostics.js` (loaded before `obs-client.js`) keeps the connection log shown on the login page after a failed login. Never log the password.
- A second cookie, `obsweb_address` (1 year, renewed on each visit, address only), pre-fills the login form. `logout()` must not clear it.
- UI components live in `js/` (`scenes.js`, `preview.js`, `selects.js`, `items-panel.js`, `audio-mixer.js`). Each is a constructor with a `destroy()` method; `js/app.js` creates them on connect and destroys them on disconnect.
- `manifest.json`, `favicon.png`, `icon/` provide "Add to Home Screen" support (no service worker, deliberately). Use relative paths so the site works from any sub-folder.
- **Login persistence** lives in `js/app.js`: a `Secure; SameSite=Strict` cookie (`obsweb_session`) holds the address + password for 24 h from the last *manual* login; auto-reconnects must never renew it. `sessionActive` stays true while the socket is down so the page doesn't change; `checkConnection()` runs on visibility/pageshow/online/focus. Don't tear the UI down as soon as the socket drops: it stays while reconnecting, and only after 10 s of visible time without success does `giveUp()` return to the login page (keeping the session cookie). Only `logout()` clears the session.

## Running & Testing
There is no build. Open `index.html`, or serve the folder (`python -m http.server 8080`). Automated tests are not set up; validate changes manually against OBS (v28+ with the WebSocket server enabled): connect (with and without a password), scene and Studio Mode switching, stream/record confirmations, the audio mixer, the scene-items drawers, profile/collection switching, and disconnect/reconnect.

## Coding Style & Naming Conventions
- JavaScript: two-space indentation, no semicolons, single quotes (see `.editorconfig`). ES2017+ (`async`/`await`) is fine; avoid frameworks and libraries beyond jQuery.
- Keep DOM building in jQuery; set user-supplied text with `.text()`/`.attr()`, never by concatenating into HTML strings.
- Every component that calls `ObsWeb.listeners()` must call `.clear()` in `destroy()` so reconnects don't stack handlers on the shared `obs` object.
- CSS: plain CSS with custom properties; BEM-ish class names, `is-*` for state.
- Icons are inline SVG defined in `js/icons.js` (`data-icon="name"`).

## Commit & Pull Request Guidelines
Keep commits focused and prefix messages with a conventional scope when possible (e.g. `fix(mixer): ...`). Pull requests should outline the user-visible impact, describe manual validation steps, and attach screenshots or screen recordings for UI changes.

## OBS Configuration Tips
Document new OBS websocket requirements in `README.md` and keep connection defaults (`DEFAULT_OBS_ADDRESS`, event subscriptions) in `js/obs-client.js`. Persist new user settings in `localStorage` so returning operators are not blocked.
