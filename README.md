# Material GNOME

Dynamic Material You (Material 3) theme for GNOME 51. Colors are taken from the wallpaper by
[matugen](https://github.com/InioX/matugen) and applied to the shell, to GTK4/libadwaita and GTK3 apps,
to the Tela-circle icons (tinted with the primary color), to the Bibata cursors, to the Ptyxis and Ghostty terminals,
to a fish prompt of its own, to ArcMenu and, optionally, to the login screen and to Firefox and Zen. A companion GNOME Shell extension adds
floating top bar islands with a battery bar, media controls and the weather, a ChromeOS-style floating
dock (notifications, quick settings and ArcMenu in it), an Alt+Tab switcher that shuffles the windows like a deck of
cards and window tiling with a layout picker that slides out from under the center island.

## Screenshots

| Dark | Light |
|---|---|
| ![Desktop, dark](docs/screenshots/dark-desktop.webp) | ![Desktop, light](docs/screenshots/light-desktop.webp) |
| ![Quick settings, dark](docs/screenshots/dark-quick-settings.webp) | ![Quick settings, light](docs/screenshots/light-quick-settings.webp) |
| ![Clock menu, dark](docs/screenshots/dark-calendar.webp) | ![Clock menu, light](docs/screenshots/light-calendar.webp) |
| ![Dock previews, dark](docs/screenshots/dark-previews.webp) | ![Dock previews, light](docs/screenshots/light-previews.webp) |
| ![Alt+Tab, dark](docs/screenshots/dark-alttab.webp) | ![Alt+Tab, light](docs/screenshots/light-alttab.webp) |
| ![Overview, dark](docs/screenshots/dark-overview.webp) | ![Overview, light](docs/screenshots/light-overview.webp) |
| ![App grid, dark](docs/screenshots/dark-grid.webp) | ![App grid, light](docs/screenshots/light-grid.webp) |

GTK4 / libadwaita apps:

| Dark | Light |
|---|---|
| ![GTK4 widgets, dark](docs/screenshots/gtk4-widgets-dark.webp) | ![GTK4 widgets, light](docs/screenshots/gtk4-widgets-light.webp) |
| ![GTK4 split view, dark](docs/screenshots/gtk4-panes-dark.webp) | ![GTK4 split view, light](docs/screenshots/gtk4-panes-light.webp) |

Wallpaper: Glass Wave 2. Shot with Blur my Shell; `tools/screenshots.sh` takes them again in a headless
GNOME Shell.

## Install

```sh
git clone https://github.com/Radinux/material-gnome.git
cd material-gnome
./install.sh                # install or update (safe to run again)
./install.sh --uninstall    # uninstall (-y: no confirmation)
./install.sh --gdm          # install, plus the login screen theme (asks for the administrator password)
./install.sh --browser      # install, plus Firefox and Zen
./install.sh --gdm --browser  # options combine
```

Log out and back in after the first install: GNOME Shell only loads a new extension at login.

install.sh also installs [ArcMenu](https://gitlab.com/arcmenu/ArcMenu) from extensions.gnome.org when it
is missing (GNOME asks for confirmation), for the dock's menu button (see [Dock](#dock)).

Requirements: GNOME 51, `matugen`, `magick` (ImageMagick), `python3` with PyGObject, pycairo and librsvg
(cursors), `git`, `adw-gtk3` (GTK3 apps), `msgfmt` (gettext: translated extension settings). On Arch and
its derivatives (CachyOS…), install.sh installs the missing ones with pacman (it asks for the administrator
password); elsewhere it lists them.
install.sh downloads Tela-circle and Bibata, each pinned to a reviewed commit. Do not use Dash to Dock at the same time: Material GNOME has its own dock.

The installer replaces the installed files with symbolic links to this repository: edit the repository,
then run `material-you-gnome` again (or change the wallpaper). Before the first install it records the
settings the theme changes (GTK3 theme, icons, cursors, accent, Ptyxis palette, wallpaper, ArcMenu's layout
and colors, `gtk-4.0/gtk.css`, `gtk-3.0/settings.ini`) in `~/.local/state/material-you-gnome/`.

Uninstalling stops the service, disables and removes the extension, puts those settings back as they
were (or GNOME's defaults for an install made before they were recorded), restores the files kept as
`.bak-<date>`, removes the generated themes, tinted icons and cursors, palette and cache, the Flatpak
access it added, the browser stylesheets, ArcMenu if install.sh installed it, and the login screen theme
if it was installed. The repository is not touched.

## Flatpak apps

Flatpak apps do not see the theme files by default. The installer adds read-only access to them in your
global Flatpak override (`flatpak override --user`), only for the entries that are not there yet:
`xdg-config/gtk-4.0` (GTK4 colors), `xdg-data/themes` (GTK3 theme) and `xdg-data/icons` (tinted icons and
cursors). The entries it added are recorded and removed on uninstall; an entry you denied (`!…`) is left
alone. Flatpak apps already open pick these up at their next start.

Flatpak apps cannot read `/usr/share/themes`, so the GTK3 theme carries its own copy of adw-gtk3 (about
0.5 MB, copied again only when the mode or the adw-gtk3 package changes). Apps with their own toolkit
(Electron, Qt) keep their own colors.

## Firefox and Zen

Optional: `./install.sh --browser` themes every Firefox and Zen profile it finds (native and Flatpak):
`browser/material-gnome.css` goes into the profile's `chrome/` folder, imported by the first line of
`chrome/userChrome.css` (created if needed; your own rules stay below it), and
`toolkit.legacyUserProfileCustomizations.stylesheets` is turned on in `user.js` when it is not on yet.
Restart the browsers once.

The stylesheet holds no color. It uses the system colors Firefox reads from the GTK3 theme (primary,
surface, surface containers, outline) and mixes the other M3 tones from them. When the service switches
the GTK3 theme, Firefox and Zen recompute these colors: open windows follow the palette and the
light/dark style live, at the same time as the rest of the desktop, without a restart. A light or dark
style forced in the browser (Zen's "Appearance") gives way to the desktop's, for web pages too.

- Firefox: tab strip in surface, toolbar in surface container, selected tab in secondary container,
  address bar as a tonal pill with a primary ring when focused, menus and panels in surface container
  high with 16 px corners, primary buttons and accents.
- Zen: the workspace gradient and grain give way to surface container, the selected tab is secondary
  container, `zen.theme.accent-color` gives way to primary.

`./install.sh --uninstall` takes the import line, the stylesheet and the `user.js` line back out (files
left empty are removed); the preference itself stays on in the profile.

## Wallpapers

`wallpapers/` holds seven "glass" wallpapers by **Rutger Paulusse**, in JPEG XL like GNOME's own
(`-l`/`-d`: light/dark pairs, GNOME switches with the style). install.sh adds them to Settings >
Appearance (`~/.local/share/gnome-background-properties/material-gnome.xml`, from
`material-gnome.xml.in`). Default wallpaper: "Glass Pill", selected on the first install (the previous
wallpaper is recorded and restored on uninstall). Each one gives its own palette: coral (Button, Shapes),
lavender (Pill), green (Wave 2), teal (Green Glass), pink (Wave 1), blue (Wave 3).

## In memory of Rutger Paulusse

This theme began with his work. Rutger Paulusse was a Dutch artist, illustrator and 3D designer from
Eindhoven. The abstract glass shapes, the soft gradients and the light of the seven wallpapers in
`wallpapers/` are his: Material GNOME was made on them, and its colors first came from them. He shared
them publicly years ago. He passed away on 21 November 2025.

They stay here, credited to him, so that his work keeps being seen every time this theme starts. If you
like them, go and see the rest of his work: [Instagram](https://www.instagram.com/rutgerpaulusse),
[Facebook](https://www.facebook.com/rutgerpaulusse).

## Cursors

[Bibata Modern](https://github.com/ful1e5/Bibata_Cursor) in the Material You colors. Bibata's SVG sources
use three placeholder colors (fill, outline, wait spinner), the ones bibata.live replaces for its custom
colors: `lib/cursors.py` replaces them with the M3 container pair, renders every cursor at 24 to 96 px
and writes an Xcursor theme (`~/.local/share/icons/Material-You-Bibata-<colors>`, about a second). As
with the classic cursors, the light style gets a light cursor with a dark outline (primary_container /
on_primary_container) and the dark style a dark cursor with a light outline. GNOME switches cursors
live; the last four color sets are kept.

## Login screen (GDM)

`./install.sh --gdm` also themes the login screen: the Material shell theme of the current style and the
wallpaper, blurred and darkened like the unlock screen, plus the cursors. The login and lock screens get
M3 controls: accounts as tonal cards (primary ring around a logged-in account), a pill password field
with a primary outline when focused, tonal round buttons and a status island. The login screen also gets
an interface of its own, as a Material You tablet's: a big clock (hours over minutes, tinted with the
primary color, the date under them) beside a card holding the accounts, then the avatar, name and
password (the clock above the card on a narrow screen; the bar's date pill goes). GDM runs GNOME Shell as the
`gdm` user, who cannot read the home folder, so the service copies the theme to
`/usr/local/share/material-gnome/gdm` (owned by you: it follows the wallpaper without root), where a
small system extension (`gdm/material-gnome-gdm@radinux.local`, enabled for GDM in
`/etc/dconf/db/gdm.d/90-material-gnome`) loads it. Only the account that ran `--gdm` updates it and can
remove it (marker in `~/.local/state/material-you-gnome/gdm`). System files: that extension in
`/usr/share/gnome-shell/extensions/`, `/etc/dconf/profile/gdm` (GDM's profile plus the gdm database,
only created if absent), the dconf database and `/usr/share/icons/Material-You-Bibata`, a link to the
cursors. `./install.sh --uninstall` removes them (GDM is back to its default theme).

## Contents

| Repository | Installed in | Role |
|---|---|---|
| `bin/material-you-gnome` | `~/.local/bin/` | Wallpaper → matugen → post.py → reloads the shell and the apps. `--watch` follows changes. |
| `lib/build-shell-template.py` | `~/.local/share/material-you-gnome/` | Builds the shell templates, light and dark, from GNOME's light and dark themes, plus the Material CSS (`EXTRA` block). |
| `lib/post.py` | same | GNOME accent, tinted Tela-circle icons (`Material-You-Tela-<hex>`), Ptyxis palette, Ghostty themes (`Material-You-Light` / `-Dark` in `~/.config/ghostty/themes`), the fish prompt's colors (`~/.cache/material-you/prompt.fish`), GTK3 theme in two a/b copies (live reload) with a GTK4 part for apps without libadwaita, ArcMenu colors. |
| `lib/idle_apps.py` | same | Quits the GTK4 apps left running without a window after a palette change. |
| `lib/cursors.py` | same | Bibata cursors in the Material You colors (`Material-You-Bibata-<colors>`). |
| `fish/material-you-prompt.fish` | `~/.config/fish/conf.d/` | fish prompt: the folder and the git branch in pills of the palette, the arrow in primary (error after a failed command), the duration of long commands on the right. Follows the wallpaper and the light/dark style in every open fish; takes the place of Starship's prompt in fish (zsh keeps it). |
| `bin/material-you-gnome-gdm` | `~/.local/bin/` | Copies the theme, wallpaper and cursors for the login screen (after `install.sh --gdm`). |
| `gdm/material-gnome-gdm@radinux.local` | `/usr/share/gnome-shell/extensions/` | Loads that theme in GDM (`--gdm` only). |
| `matugen/` | `~/.config/matugen/` | matugen configuration and templates (GTK4, GTK3, palette). |
| `systemd/material-you-gnome.service` | `~/.config/systemd/user/` | Runs `material-you-gnome --watch` with the session. |
| `extension/material-gnome@radinux.local` | `~/.local/share/gnome-shell/extensions/` | `theme.js` (shell theme), `panel.js` (top bar, battery, privacy chip), `media.js` (media controls), `weather.js` (weather), `popups.js` (menus unfolding from their button, or out of the center island), `warmup.js` (popups, dock previews, Alt+Tab and the layout picker drawn once ahead, so their first use in a session does not stutter), `reveal.js` (chips opening and closing), `dock.js` (dock, quick settings, ArcMenu button), `notifications.js` (notifications in the dock), `switcher.js` (Alt+Tab), `tiling.js` (tiling), `autotile.js` (auto-tiling); settings in four tabs (`prefs.js`). |
| `po/` | `extension/…/locale/` | Translations of the extension settings (compiled by install.sh). |
| `wallpapers/` | `~/.local/share/backgrounds/material-gnome/` | Wallpapers and their Settings > Appearance entry. |
| `browser/material-gnome.css` | Firefox / Zen profiles, `chrome/` | Browser window in the GTK3 theme's colors, live (`--browser` only). |
| `tools/` | — | Headless previews and checks: GTK4 theme (widget gallery), shell and extension, login screen, browsers. |

Generated files, outside the repository: `~/.config/matugen/templates/gnome-shell-{light,dark,bms}.css`,
`~/.themes/Material-You`, `~/.config/gtk-4.0/gtk.css`, `~/.local/share/themes/Material-You-GTK3-{a,b}`,
`~/.local/share/icons/Material-You-Tela-*`, `~/.local/share/icons/Material-You-Bibata-*`, `~/.cache/material-you`.

## GTK4 / libadwaita apps

`matugen/templates/gtk.css` defines the M3 color roles (`--md-primary`, `--md-secondary-container`…)
for light and dark, wires them to the libadwaita variables, then redraws the widgets: pill buttons,
secondary_container toggles, M3 switches, 18 px check boxes, bar-handle sliders, filled text fields,
preference lists as separated segments, sidebar and tabs with a pill indicator (28 px corners in
sidebars, so that a tall row stays a rounded rectangle instead of an oval), dialogs with 28 px
corners, tooltips and toasts on inverse_surface. In split views (Files, Settings…), the sidebar and the
content are cards laid in a plain frame, an idea taken from the Magnetic theme (M3 list-detail layout).

Note: GTK loads this file with the "user" priority, which comes before libadwaita whatever the
specificity. A broad rule also overrides Adwaita's special cases, which must be given again (see the
linked buttons and spin buttons in the template). GTK only reads this file when an app starts: an open
window keeps the previous palette until the app is reopened (the light/dark switch is live, both are in
the file). After a palette change, `lib/idle_apps.py` quits the GTK4 apps that still run in the
background without a window (Files, Settings, Ptyxis…: GApplication services), unless they are busy
or writing files, so that they come back with the new colors.

GTK4 apps without libadwaita (a plain `Gtk.Application`) use the theme named in the GNOME settings
instead of libadwaita's. `lib/post.py` gives `Material-You-GTK3-a/b` a `gtk-4.0` folder for them: adw-gtk3's
copy of the libadwaita stylesheet, so they take the same variables from `gtk.css` and look like the other
apps (title bar, selection, sliders…), plus the GTK3 named colors (`theme_bg_color`…) for apps that look
them up. Switching a/b reloads them live, unlike libadwaita apps. An app's own stylesheet loaded with
the "application" priority still comes after `gtk.css`: to keep its own colors over the theme, it must
use `Gtk.STYLE_PROVIDER_PRIORITY_USER + 1`.

## Shell theme

Loaded by the Material GNOME extension itself (not by User Themes): disabling the extension brings back
GNOME's default theme, enabling it brings Material You back. A palette change is one crossfade:
`material-you-gnome` first prepares everything (palette, icon tint, cursors, staged shell CSS), then the
extension covers the screen with a still image of it while the shell theme, accent, GTK3 theme, icons,
cursors and terminal palette switch underneath, and the image fades out (`theme-transition` key). When
nothing changed (same wallpaper, session start), nothing is reloaded. The light or dark variant follows the
style and switches immediately, as one crossfade: the screen is covered with the image of the old style
at once, the shell and then the service switch everything underneath, and the image fades out (the
service says when it is still working, the image waits for it). After each change the service prepares
the other style in the background (icon tint and cursors of its palette: GNOME's light/dark wallpaper
pairs give two palettes), so that a switch has nothing to build. Both shell variants stay parsed in memory (the other one is prepared in the
background), so a switch does not read and parse the CSS again. The CSS generated by matugen is reread
when its content changes. A light/dark switch only redoes what depends on the style: the Ptyxis palette
(which holds both) is not reloaded, nor Ghostty (install.sh sets `theme = light:Material-You-Light,dark:Material-You-Dark`
in its configuration, in a block removed on uninstall: it switches itself; a new wallpaper reloads it with
SIGUSR2, Ghostty 1.2 or later), and the login screen keeps a blurred copy of each wallpaper; Status Tray and the
login screen are updated after the crossfade, not during it. On the lock screen the theme stays (GNOME
disables extensions there).

- **Top bar**: floating islands; a full bar from edge to edge, darker than the windows' header bars,
  unfolds behind them (the islands fade out on it, their chips stay) while a window is maximized (setting: automatic, always islands, or always the full bar). The islands never move nor
  change size, and neither does the space kept for the bar: maximized windows are not resized.
  The workspace indicator is on the left (kept visible even if ArcMenu hides the Activities button). The
  right island ends with the battery: a bar (on_surface, primary while charging, error under 15 %) and
  the percentage on its right, hidden on a computer without a battery. The quick settings are in the dock.
  While the camera or the microphone is in use, a green chip with their icons opens the right island
  (like Android's privacy chip; a muted microphone does not count). While something plays or is paused,
  a media chip follows the clock in the center island, after a dot, in the cover's colors and of a set width: round
  cover, title and artist (scrolling when too long, as Android's marquee: the text goes out whole
  before its start comes back), rounded previous /
  play-pause / next buttons that light up under the pointer, and the part played filling the chip from
  behind the cover. Its menu is a card as wide as the chip, in the cover's colors (like Android's media
  player; translucent over the blur when Blur my Shell blurs the popups): large cover, title, artist, album, a seekable progress bar with the remaining time (its
  played part waving up and down to the handle while it plays, in long soft waves as on Android), shuffle · previous /
  play-pause / next · repeat (round buttons, a tonal circle under the pointer), the app and its volume,
  the other players; synced lyrics when turned on (off by default: the song's title and artist are sent
  out), found as the MikeTune player finds them: YouTube Music's own first (its video from the player's
  YouTube address, else the first song of a YouTube Music search whose title matches), else lrclib.net
  searched by artist and title cleaned of "(Official Video)" and the like, then without "feat.", the
  result closest in length, synced lines first; unrolling when turned
  on, the line being sung kept in the middle, a click on a line goes there. Every MPRIS player on the session bus, no other extension needed (`media.js`, can be turned off). Chips sit 4 px
  from every edge of their island, ends included. These two chips open in width from their place, the
  island growing with them, and close the same way (`reveal.js`; instant with animations off).
  The menus of the center island (clock, weather, media) all hang centered under it, and come out of
  it: one shape of the island's color pulled down like a roller blind, the menu showing as it unrolls
  (1 s), rolled back up when it closes (0.3 s; a click while it unrolls closes it at once). The menu
  hangs from the island by round concave corners; under an island narrower than it, the corners go the
  other way, from the island's round ends out onto the menu; with the full bar it hangs from the bar.
  Going from one of these menus to another on hover, the shape follows (M3 container transform,
  `popups.js`). The other menus unfold from their button and close where they are.
  The weather sits just before the clock, the two as one pill cut in two (M3 split button: same color
  and height, 2 px apart, 8 px corners where they meet): icon and temperature. Its menu is a card
  centered on the screen, as the clock menu: the place (a click opens
  GNOME Weather), when it was updated and a refresh button; now (icon, temperature, condition; feels
  like, today's high and low on one line); one strip with the wind, the humidity and the next sunrise
  or sunset; the next 24 hours scrolled sideways and the next 5 days with their range of temperatures,
  the chance of rain only from 30 %. Kept light: the rest is in GNOME Weather. The card scrolls on a screen too short for it. Data from [Open-Meteo](https://open-meteo.com)
  (free, no key; the place's coordinates are sent there), updated every 15 minutes, when the network
  comes back and when the menu opens on old data. The place is GNOME Weather's, or a city searched for
  in the settings; units automatic (from the region), metric or imperial (`weather.js`, can be turned
  off). It replaces a weather extension such as SimpleWeather: disable that one to avoid two.
- **Quick settings**: in the spirit of Android 14-16, off tiles as surface_container_highest pills, on
  tiles in primary with less round corners, tiles with a menu as M3 split buttons (two parts 2 px
  apart), thick pill sliders, top buttons as tonal circles; submenus as plain cards, with no grey veil
  over the rest in the light style.
- **Dialogs**: M3 dialogs, surface_container_high with 28 px corners, the headline in regular weight
  aligned left, pill buttons (tonal, the default one filled in primary).
- **Clock menu and notifications**: same family, Today / Clocks cards and notifications as rounded
  surface_container_highest cards, tonal Clear button, matching banners. The notifications live in the
  dock; the clock menu keeps the calendar, with no weather nor world clocks, and is centered on the screen even
  when the media chip pushes the clock aside (`panel.js`).
- **Menus, dialogs, OSD**: tinted surface, rounded items with M3 state layers, tonal submenus; OSD
  (volume, brightness) and workspace switcher as surface_container_high pills, lifted above the dock.
  Switches are M3's: a 52 × 32 track, outlined when off with a small handle, filled in primary when on
  with a grown on-primary handle, a state layer around the handle under the pointer.

With Blur my Shell, its blur is kept but tinted by the Material surface instead of its grey veil. Those
rules are in `gnome-shell-bms.css` (both styles, picked by the `material-light`/`material-dark` class of
`#uiGroup`): the extension loads it as an extension stylesheet, because St gives the `!important` of
extensions precedence over the theme's.

## Dock

A floating ChromeOS-like shelf (`dock.js`) on the main screen: menu button on the left, favorites then
running apps in the center, notifications and quick settings on the right. A line under running apps (longer, in primary,
for the active app). Too many apps for the room between the menu button and the quick settings: the
icons keep their size, the row takes all the room from the menu button to the quick settings and
scrolls smoothly while the pointer is near one of its ends (within two apps of it), the faster the closer (also while dragging
an app onto it), its cut ends fading. A new
app's icon makes its room, the others sliding apart, and grows in from its center; a gone one shrinks
out and its room closes. Without
auto-hide it reserves its space: maximized windows stop above it. Hidden, it shows a moment when a window
is minimized (where the window went). It hides in fullscreen and, by default,
in the overview. The overview dash is hidden.

The menu button is ArcMenu's own: when ArcMenu is enabled, its button leaves the top bar for the dock
and takes the look of the dock's ring launcher, as big as an app icon. ArcMenu opens, closes and places
its menu right above it (the same gap as between the dock and the screen edge), and the button is filled
while the menu is open. Without ArcMenu, the ring launcher opens and closes the app grid. The button
goes back to the top bar when the dock is disabled. ArcMenu's menu takes the palette, live: `lib/post.py`
writes its theme colors (surface_container background, secondary_container on hover and selection,
outline_variant border and separators); its corners, border width and font stay as set. `install.sh`
installs ArcMenu if it is missing, enables it, picks its Chromebook layout, hides its button from the top
bar and lets the menu follow its button. An ArcMenu installed this way is removed on uninstall; one that
was already there is kept.

- Right click on the dock's background: Material GNOME's settings, or the Extensions app (GNOME's, or
  Extension Manager).
- Separate workspaces (setting, off by default): the running apps and their dot only count the windows of
  the current workspace; clicking an app whose windows are elsewhere opens a new one here.
- Hover an icon: previews of the windows of the active workspace (click to go there, cross to close), or
  the app name if it has none.
- Click: launches the app or goes to its window; on the app in front, minimizes it (or goes to the next
  window). Ctrl+click or middle click: new window. Right click: app menu.
- Drag and drop: reorders favorites (an empty slot shows where the icon will land). A running unpinned
  app, or an app dragged from the grid, is pinned where it is dropped.
- Every window gets the position of its icon (Mutter icon geometry, like Dash to Dock): GNOME's minimize
  animation and Compiz alike magic lamp dive into the right icon, even when the dock is hidden, and the
  magic lamp ends in the middle of the icon instead of the screen edge. With several screens, a window
  on a screen without the dock travels down to its icon too.
- Quick settings (idea and method from Dash to Panel): the quick settings button moves to the right of
  the dock as a tonal chip, like the ChromeOS status area, and its menu opens above. Super+S brings a
  hidden dock back.
- Notifications (`notifications.js`): a bell joined to the quick settings as one pill cut in two, with
  the number of notifications when there are some (crossed out in Do Not Disturb). Its menu holds
  GNOME's notification list, taken out of the clock menu; Super+V opens it.

Settings (Extensions app → Material GNOME, or `gnome-extensions prefs material-gnome@radinux.local`),
applied immediately: show the dock, auto-hide (never, when a window overlaps it, always), which windows
hide it (any window, or only the focused one), visible in the
overview, running apps, separate workspaces, previews and their delay, minimize on click, icon
size, icon padding, dock padding, corner radius (60 = pill).

## Alt+Tab

Material GNOME takes over Alt+Tab and Super+Tab (and switching between windows): the windows as a deck
of cards (`switcher.js`). The selected one in front, the others stacked behind it, each step smaller,
dimmer, up and to the right, the whole deck slightly turned; the desktop behind blurred and dimmed, the
front window's icon and title under it. Tab shuffles: the front card slides out to the side and goes
under the deck while the others come one step forward (Shift+Tab: the bottom card comes back to the
front). Opening, the windows fly from their place into the deck; on release, the chosen one flies back to
its place. Keyboard and mouse as in GNOME: Tab / Shift+Tab, arrows, W to close, current workspace only if
`org.gnome.shell.window-switcher current-workspace-only`. Setting: enabled (otherwise GNOME's app
switcher comes back).

## Tiling

Window tiling in the island design, in the spirit of Tiling Assistant (`tiling.js`):

- drag a window to a side edge: half; near a corner: quarter; to the top edge: maximized. Where it will
  land is previewed as a see-through island outlined in the primary color;
- while a window is dragged, a tab comes out under the center island of the top bar; bring the
  window there and a layout picker slides out from under the island (halves, thirds, 2/3 + 1/3,
  quarters, top/bottom, full screen): the zone under the pointer is highlighted and previewed. Zones
  are round at the layout's corners and nearly square where they meet, like a connected group;
- after a tile, the free space offers the other windows of the workspace (thumbnails): the one clicked
  fills it, and so on. Escape or a click elsewhere closes it;
- tiled windows keep an 8 px gap around and between them (the islands' margin: they line up with the top
  bar and the dock), resize together (the neighbors follow the dragged edge), and get their own size back
  when dragged away, under the pointer at the same place;
- Super+Left/Right: half (from the other half, back to its own size; from the edge, to the next monitor;
  thirds and quarters move one step); Super+Up: maximize, or the top half of a tiled column; Super+Down:
  own size back, bottom half, or minimize; Super+numpad: halves, quarters (1 3 7 9), maximize (5).

**Auto-tiling** (`autotile.js`): switched with the icon in the right island of the top bar (its menu) or
Super+Y. The normal windows of each workspace and monitor share it, as in a tiling window manager:

- a new window splits the focused one in two along its longer side; a closed, minimized or moved away
  window gives its place back; a lone window fills the work area with the gap;
- drag a window onto another to swap them (onto an empty monitor: it moves there); dropped elsewhere, it
  goes back to its place;
- resizing a window moves the split line it is on, and the neighbors follow;
- Super+arrows swap the window with its neighbor in that direction (with none above: maximize, Super+Down
  brings it back);
- dialogs, fixed-size windows and windows on every workspace stay floating.

While tiling is on, GNOME's own edge tiling and its Super+arrow shortcuts are turned off; their values are
given back when it is turned off. Tiling Assistant and this tiling would fight over the same windows:
while Tiling Assistant is enabled, Material GNOME leaves it the job (the settings say so). Settings:
enabled, auto-tiling, icon in the top bar, layout picker, fill the free space, gap.

## Development

GNOME Shell does not reload the code of an extension that is already loaded: after changing
`extension/`, log out and back in. CSS changes apply live: the shell template is rebuilt when GNOME or
`lib/build-shell-template.py` changes, at the next run of the service
(`systemctl --user restart material-you-gnome`).

Previews without touching the desktop (headless mutter / GNOME Shell, private D-Bus and settings):

```sh
tools/preview-gtk4.sh                 # → $XDG_RUNTIME_DIR/preview-gtk4/{widgets,dialog,panes,plain}-{light,dark}.png
tools/preview-shell.sh                # → $XDG_RUNTIME_DIR/preview-shell/*.png + *.txt (one ": true" per passed check)
PREVIEW_SHELL_BLUR=1 tools/preview-shell.sh   # same with Blur my Shell and the session's settings
PREVIEW_SHELL_LAMP=1 tools/preview-shell.sh   # same with Compiz alike magic lamp
tools/preview-gdm.sh                  # login screen → $XDG_RUNTIME_DIR/preview-gdm/gdm{,-users,-password}.png
tools/preview-browser.sh [firefox|zen]  # → $XDG_RUNTIME_DIR/preview-browser/{light,live-dark}.png + live.txt
tools/screenshots.sh                  # README screenshots → docs/screenshots/*.webp
```

`tools/test-shell@local` opens two apps, then with a virtual pointer and keyboard exercises the dock
(hover, launcher, drag and drop, auto-hide), the top bar and battery bar, quick settings, menus, OSD,
Alt+Tab, the theme lifecycle (light/dark switch with both variants kept, palette crossfade) and tiling
(edges, picker, snap assist, resizing together, shortcuts; `PREVIEW_SHELL_ONLY=tiling` runs only those),
the media chip and card with a fake MPRIS player (`=media`) and the weather with a fake Open-Meteo
answer, without network (`=weather`).

To translate the extension (its settings and the weather): `xgettext --from-code=UTF-8 -L JavaScript -k_
--add-comments=Translators -o po/material-gnome.pot extension/material-gnome@radinux.local/{prefs,weather}.js`,
then add `po/<lang>.po`.

## Credits and license

- Wallpapers: **Rutger Paulusse** (see [In memory of Rutger Paulusse](#in-memory-of-rutger-paulusse)).
  They are not covered by the GPL; all rights remain with him and his heirs (see `wallpapers/README.md`).
- Icons: [Tela-circle](https://github.com/vinceliuice/Tela-circle-icon-theme) by vinceliuice (GPL-3.0),
  downloaded by install.sh, not included here.
- Cursors: [Bibata](https://github.com/ful1e5/Bibata_Cursor) by Abdulkaiz Khatri (ful1e5) (GPL-3.0),
  downloaded by install.sh, not included here.
- [ArcMenu](https://gitlab.com/arcmenu/ArcMenu) (GPL-2.0), installed by install.sh from
  extensions.gnome.org, not included here.
- Ideas taken from [Dash to Panel](https://github.com/home-sweet-gnome/dash-to-panel) (quick settings in
  the dock), [Dash to Dock](https://github.com/micheleg/dash-to-dock) (icon geometry) and the Magnetic GTK
  theme (panes).

The code of this repository is free software under the [GNU General Public License](LICENSE), version 3
or (at your option) any later version.
