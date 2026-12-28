# OBS-web-plus

#### The NEW easiest way to control [OBS](https://obsproject.com/) remotely

OBS-web-plus is a fork of [OBS-web](https://github.com/Niek/obs-web) by [Niek van der Maas](https://niekvandermaas.nl/) and its contributors. It was modified by Nate Jensen in December 2026: rebuilt with plain HTML5, jQuery and CSS, with a new dark design and persistent login.

<img src="screenshots/main1.png" alt="OBS-web-plus screenshot" width="300">

Improvements:
- Unlike `obs-web` you don't get logged out of iPhone->Chrome each time you switch away from the web page and then return. You remain logged in for 24 hours or until you tap `Logout`.
- Dark theme only. No more blinding white backgrounds.
- Optimized for phone use (but laptop works fine too).
- When leaving the logged-in control panel and coming back, your vertical scroll position is maintained so that you don't have to scroll back down each time.
- Completely rewritten dev stack from Svelte/SvelteKit to HTML5/CSS/jQuery.

Website: <http://obswebplus.ufpickup.in/>

---

#### Features:

- No installation or extra software is needed, works in any modern browser (desktop + mobile)
- Support for local network control, plus internet control through [WSS tunnels](https://github.com/obsproject/obs-websocket/blob/4.x-compat/SSL-TUNNELLING.md)
- Easily switch scenes and start/stop streaming and recording
- Support for Studio Mode (preview and program scenes)
- Support for Virtual Camera
- Live view of preview & output, updating 1 fps
- Wakelock support (keeps the screen on)
- Replay Buffer button
- Easy bookmarking/deeplink by specifying host in URL
- Profile switching support
- Scene Collections switching support
- Custom transition support
- Extra features:
  - Hide scenes that have `(hidden)` in their name
  - Switch sources in scenes with `(switch)` in their name visually by thumbnails


---

#### Requirements:

- [OBS Studio](https://obsproject.com/) 28 or newer - the obs-websocket server is built in
- Enable the server in OBS under `Tools -> WebSocket Server Settings -> Enable WebSocket Server` (set a password there; the default port is 4455)
- Optionally: a tunnel service or reverse proxy if you want to control OBS outside your local network (needed for `wss://`, see below)

---

#### Running it:

There is nothing to build or install. The app is plain static files: HTML5, [jQuery](https://jquery.com/) and standard CSS (no framework, no bundler, no `node_modules`).

- Open `index.html` in a browser, or
- Put the folder on any static web server (nginx, Apache, IIS, S3, GitHub Pages, ...), or
- For quick local testing: `python -m http.server 8080` in this folder, then open <http://localhost:8080/>.

The app works over **http** or **https**. From an `https://` page the browser only allows a secure `wss://` connection to OBS, so OBS must then be reachable through a `wss://` endpoint (e.g. a reverse proxy or tunnel). From an `http://` page a plain `ws://` address (e.g. `ws://192.168.1.20:4455`) works, and the OBS password handshake falls back to a built-in JavaScript SHA-256 because browsers hide `crypto.subtle` outside secure contexts. Note that over plain http the password and session cookie are not encrypted.

**Staying logged in:** after you log in, the OBS address and password are stored in a cookie (`Secure`, `SameSite=Strict`) that lasts **24 hours from the last login**. Switching to another app and back, locking the phone, or reloading the page keeps you logged in and on the same page: the app shows a "Reconnecting to OBS…" banner and silently re-establishes the connection. Automatic reconnects do not extend the 24 hours. If reconnecting fails for 10 seconds (for example after you leave the Wi-Fi network OBS is on), you are returned to the login page with the form still filled in. Your vertical scroll position is kept in a one-day cookie, so you come back to the same spot. The **Log out** button logs out and deletes the cookie. Note that the password is readable by this site's own scripts (it has to be, to reconnect), so only use this on a device you trust.

The OBS address alone is also kept in a second cookie for up to a year, to pre-fill the login form. Logging out does not delete it.

#### Project layout:

| Path | Purpose |
| --- | --- |
| `index.html` | The whole page: navbar, connect form, containers, dialogs |
| `css/style.css` | All styling (plain CSS) |
| `js/jquery.min.js` | jQuery 3.7.1, bundled so the app works offline |
| `js/obs-client.js` | obs-websocket v5 client on the native `WebSocket` API (+ `crypto.subtle`/JS SHA-256 for auth), plus shared helpers |
| `js/app.js` | Login cookie, auto-reconnect, navbar controls, confirmation + QR dialogs |
| `js/scenes.js`, `preview.js`, `selects.js`, `items-panel.js`, `audio-mixer.js` | The UI components |
| `js/audio-helpers.js`, `js/icons.js` | Audio maths/constants and inline SVG icons ([Material Design Icons](https://pictogrammers.com/library/mdi/) by Pictogrammers, Apache 2.0) |
| `manifest.json`, `icon/` | "Add to Home Screen" support |

## Contributors to the original OBS-web ✨

Thanks go to these wonderful people, whose work on [OBS-web](https://github.com/Niek/obs-web) this fork builds on ([emoji key](https://allcontributors.org/docs/en/emoji-key)):

<!-- ALL-CONTRIBUTORS-LIST:START - Do not remove or modify this section -->
<!-- prettier-ignore-start -->
<!-- markdownlint-disable -->
<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/verstaerker-583"><img src="https://avatars2.githubusercontent.com/u/40574338?v=4?s=100" width="100px;" alt="verstaerker-583"/><br /><sub><b>verstaerker-583</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=verstaerker-583" title="Code">💻</a></td>
      <td align="center" valign="top" width="14.28%"><a href="http://crazy4groovy.blogspot.ca"><img src="https://avatars0.githubusercontent.com/u/1110812?v=4?s=100" width="100px;" alt="crazy4groovy"/><br /><sub><b>crazy4groovy</b></sub></a><br /><a href="https://github.com/Niek/obs-web/issues?q=author%3Acrazy4groovy" title="Bug reports">🐛</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/isctylr"><img src="https://avatars0.githubusercontent.com/u/24595776?v=4?s=100" width="100px;" alt="Isaac Taylor"/><br /><sub><b>Isaac Taylor</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=isctylr" title="Code">💻</a> <a href="#ideas-isctylr" title="Ideas, Planning, & Feedback">🤔</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/darthclide"><img src="https://avatars1.githubusercontent.com/u/46735828?v=4?s=100" width="100px;" alt="darthclide"/><br /><sub><b>darthclide</b></sub></a><br /><a href="https://github.com/Niek/obs-web/issues?q=author%3Adarthclide" title="Bug reports">🐛</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://blog.rodrigograca.com/"><img src="https://avatars2.githubusercontent.com/u/1134310?v=4?s=100" width="100px;" alt="Rodrigo Graça"/><br /><sub><b>Rodrigo Graça</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=rodrigograca31" title="Documentation">📖</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/feitosa-daniel"><img src="https://avatars2.githubusercontent.com/u/1847734?v=4?s=100" width="100px;" alt="Daniel Feitosa"/><br /><sub><b>Daniel Feitosa</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=feitosa-daniel" title="Code">💻</a></td>
      <td align="center" valign="top" width="14.28%"><a href="http://linkedin.com/in/arun-woosaree"><img src="https://avatars1.githubusercontent.com/u/8227297?v=4?s=100" width="100px;" alt="Arun Woosaree"/><br /><sub><b>Arun Woosaree</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=Arunscape" title="Code">💻</a></td>
    </tr>
    <tr>
      <td align="center" valign="top" width="14.28%"><a href="https://avil13.com"><img src="https://avatars3.githubusercontent.com/u/1606172?v=4?s=100" width="100px;" alt="Aleksey Pivkin"/><br /><sub><b>Aleksey Pivkin</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=avil13" title="Code">💻</a> <a href="#ideas-avil13" title="Ideas, Planning, & Feedback">🤔</a></td>
      <td align="center" valign="top" width="14.28%"><a href="http://www.nathaneaston.com/"><img src="https://avatars.githubusercontent.com/u/10368650?v=4?s=100" width="100px;" alt="Nathan Easton"/><br /><sub><b>Nathan Easton</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=ndragon798" title="Code">💻</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://www.shortcord.com"><img src="https://avatars.githubusercontent.com/u/3823744?v=4?s=100" width="100px;" alt="Tristan Smith"/><br /><sub><b>Tristan Smith</b></sub></a><br /><a href="https://github.com/Niek/obs-web/issues?q=author%3Ateh-random-name" title="Bug reports">🐛</a></td>
      <td align="center" valign="top" width="14.28%"><a href="http://filiphanes.sk"><img src="https://avatars.githubusercontent.com/u/33264909?v=4?s=100" width="100px;" alt="Filip Hanes"/><br /><sub><b>Filip Hanes</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=filiphanes" title="Code">💻</a> <a href="#ideas-filiphanes" title="Ideas, Planning, & Feedback">🤔</a> <a href="#design-filiphanes" title="Design">🎨</a> <a href="https://github.com/Niek/obs-web/issues?q=author%3Afiliphanes" title="Bug reports">🐛</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/TotalInternalReflection"><img src="https://avatars.githubusercontent.com/u/49660235?v=4?s=100" width="100px;" alt="TotalInternalReflection"/><br /><sub><b>TotalInternalReflection</b></sub></a><br /><a href="https://github.com/Niek/obs-web/issues?q=author%3ATotalInternalReflection" title="Bug reports">🐛</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://www.nossa.me/"><img src="https://avatars.githubusercontent.com/u/17525117?v=4?s=100" width="100px;" alt="Alessio Nossa"/><br /><sub><b>Alessio Nossa</b></sub></a><br /><a href="#ideas-alessionossa" title="Ideas, Planning, & Feedback">🤔</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://tt2468.net"><img src="https://avatars.githubusercontent.com/u/28720189?v=4?s=100" width="100px;" alt="tt2468"/><br /><sub><b>tt2468</b></sub></a><br /><a href="#ideas-tt2468" title="Ideas, Planning, & Feedback">🤔</a></td>
    </tr>
    <tr>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/donahuetech"><img src="https://avatars.githubusercontent.com/u/28513975?v=4?s=100" width="100px;" alt="donahuetech"/><br /><sub><b>donahuetech</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=donahuetech" title="Code">💻</a> <a href="#ideas-donahuetech" title="Ideas, Planning, & Feedback">🤔</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/AshwinSatyawan"><img src="https://avatars.githubusercontent.com/u/40487239?v=4?s=100" width="100px;" alt="AshwinSatyawan"/><br /><sub><b>AshwinSatyawan</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=AshwinSatyawan" title="Documentation">📖</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/ewized"><img src="https://avatars.githubusercontent.com/u/1458852?v=4?s=100" width="100px;" alt="ewized"/><br /><sub><b>ewized</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=ewized" title="Code">💻</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/bzip22"><img src="https://avatars.githubusercontent.com/u/21367547?v=4?s=100" width="100px;" alt="bzip22"/><br /><sub><b>bzip22</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=bzip22" title="Code">💻</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/Roknix"><img src="https://avatars.githubusercontent.com/u/7025697?v=4?s=100" width="100px;" alt="Rok"/><br /><sub><b>Rok</b></sub></a><br /><a href="https://github.com/Niek/obs-web/commits?author=Roknix" title="Code">💻</a></td>
    </tr>
  </tbody>
</table>

<!-- markdownlint-restore -->
<!-- prettier-ignore-end -->

<!-- ALL-CONTRIBUTORS-LIST:END -->

Contributions to OBS-web-plus are welcome: open an [issue or pull request](https://github.com/HerrimanCoder/obs-web-plus/issues).

## License

[GNU General Public License v3.0](LICENSE), the same as the original OBS-web. Bundled [jQuery](https://jquery.com/) is MIT licensed and the Material Design Icons are Apache 2.0 licensed.
