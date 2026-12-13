// Material You shell theme, tied to the extension: loaded when enabled, GNOME's default theme
// comes back when disabled (like User Themes does, without going through it).
// - matugen generates two variants (~/.themes/Material-You/gnome-shell/gnome-shell-{light,dark}.css):
//   the one of the current style (light/dark) is loaded and switched as soon as the style changes,
//   like GNOME's theme; they are reread when they change (new wallpaper), but only if the content of
//   the one in use really changed: reloading the theme restyles the whole shell (matugen rewrites
//   both variants on every run, often identically).
//   Without variants (older install), gnome-shell.css.
// - Our rules that replace Blur my Shell's (gnome-shell-bms.css) are loaded as an extension
//   stylesheet: St gives those precedence over the theme, so a Blur my Shell !important would
//   otherwise beat all of ours (its dark veil stayed on light menus).
// - While the extension is enabled, the theme is kept if something else reloads the shell theme
//   (User Themes switching back to the default theme, for example).
// - Both variants stay parsed in memory (an St.Theme each, the other one prepared in the
//   background): switching style is a set_theme, not reading and parsing ~500 KB of CSS again
//   (ours and GNOME's default one). A variant is parsed again only when its file, or the set of
//   extension stylesheets, changed.
// - Locked screen: GNOME disables extensions, but the theme stays (no flicker).
// - Palette change: one crossfade. material-you-gnome prepares everything first (palette, icons,
//   cursors), then writes "start" to the theme-transition key: the screen is covered with a still
//   image of itself, "ready" is answered, the service switches the shell theme, accent, GTK3 theme,
//   icons and cursors underneath, then writes "end": the theme is reloaded at once and the image
//   fades out. Without it, the shell, the apps, the icons and the cursor changed one after the other.
// - Light/dark switch: the screen is covered at once, with the image of the old style, before the
//   shell switches; the service then finds it covered ("ready" at once), switches the rest and writes
//   "end". Covering only when the service started showed the new style already (shell and libadwaita
//   apps switch by themselves): a pause, then a jump.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const RELOAD_DELAY = 300; // ms: matugen writes the files in several steps
const FADE_HOLD = 300;    // ms after the switch before the fade: time for the apps to redraw
const FADE_TIME = 450;    // ms of crossfade
const TRANSITION_TIMEOUT = 5000; // ms: the image goes away even if "end" never comes
const SCHEME_TIMEOUT = 1500; // ms: same, for a light/dark switch (the service needs ~0.5 s), unless
                             // the service says it is working ("preparing": up to TRANSITION_TIMEOUT)
const PREPARE_DELAY = 2000; // ms after a switch before parsing the other variant

function sameFiles(a, b) {
    return a.length === b.length && a.every((file, i) => file.equal(b[i]));
}

Gio._promisify(Shell.Screenshot.prototype, 'screenshot_stage_to_content');

export function themeDir() {
    return GLib.build_filenamev([GLib.get_home_dir(), '.themes', 'Material-You', 'gnome-shell']);
}

export class MaterialTheme {
    constructor(settings) {
        this._settings = settings;
        this._overlay = null;
        this._covering = false;
        this._transitionId = 0;
        this._fadeId = 0;
        this._fading = null;
        this._dir = Gio.File.new_for_path(themeDir());
        this._reloadId = 0;
        this._loaded = null; // [path, contents] of the loaded stylesheet
        this._bms = null;    // [Gio.File, contents] of the loaded Blur my Shell stylesheet
        this._themes = new Map(); // stylesheet path → {theme, contents}: the parsed variants
        this._prepareId = 0;
        this._monitor = this._dir.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.connect('changed', (_m, file) => {
            if (file.get_basename().endsWith('.css'))
                this._queueReload();
        });
        St.Settings.get().connectObject('notify::color-scheme', () => {
            this._onScheme().catch(e => console.warn(`Material GNOME: ${e.message}`));
        }, this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => this._keep(), this);
        this._settings.connectObject('changed::theme-transition', () => this._onTransition(), this);
        if (this._settings.get_string('theme-transition'))
            this._settings.set_string('theme-transition', ''); // left over from a previous session
        this._apply();
    }

    _onTransition() {
        const state = this._settings.get_string('theme-transition');
        if (state === 'preparing') {
            // The service is working (new icon tint or cursors: a few seconds): the image of a
            // light/dark switch waits for its "end"
            if (this._overlay)
                this._armTimeout(TRANSITION_TIMEOUT);
        } else if (state === 'start')
            this._cover().catch(e => console.warn(`Material GNOME: ${e.message}`));
        else if (state === 'end')
            this._uncover();
    }

    // Light/dark: cover with the old style first, then switch the shell underneath
    async _onScheme() {
        if (St.Settings.get().enable_animations && !Main.sessionMode.isLocked && this.loaded &&
            !this._overlay && !this._covering)
            await this._cover(SCHEME_TIMEOUT);
        this._apply();
    }

    // Still image of the screen on top of everything (the pointer stays live above it)
    async _cover(timeout = TRANSITION_TIMEOUT) {
        if (this._overlay || this._covering) {
            this._settings.set_string('theme-transition', 'ready');
            return;
        }
        this._clearTransition();
        if (St.Settings.get().enable_animations && !Main.sessionMode.isLocked) {
            this._covering = true;
            try {
                const [content] = await new Shell.Screenshot().screenshot_stage_to_content();
                if (this._covering) {
                    this._overlay = new St.Widget({content, reactive: false});
                    this._overlay.add_constraint(new Clutter.BindConstraint({
                        source: global.stage,
                        coordinate: Clutter.BindCoordinate.ALL,
                    }));
                    Main.layoutManager.uiGroup.add_child(this._overlay);
                    Main.layoutManager.uiGroup.set_child_above_sibling(this._overlay, null);
                }
            } finally {
                this._covering = false;
            }
        }
        const state = this._settings.get_string('theme-transition');
        this._armTimeout(state === 'preparing' ? TRANSITION_TIMEOUT : timeout);
        if (state === 'start')
            this._settings.set_string('theme-transition', 'ready');
    }

    // The image goes away by itself after this delay, even if "end" never comes
    _armTimeout(timeout) {
        if (this._transitionId)
            GLib.source_remove(this._transitionId);
        this._transitionId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeout, () => {
            this._transitionId = 0;
            this._uncover();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Everything is switched underneath: theme reloaded now (not 300 ms later), then the image fades
    _uncover() {
        if (this._transitionId)
            GLib.source_remove(this._transitionId);
        this._transitionId = 0;
        this._covering = false;
        if (this._reloadId) {
            GLib.source_remove(this._reloadId);
            this._reloadId = 0;
        }
        this._apply();
        const overlay = this._overlay;
        this._overlay = null;
        if (overlay) {
            this._dropPendingFade();
            this._fading = overlay;
            this._fadeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FADE_HOLD, () => {
                this._fadeId = 0;
                this._fading = null;
                overlay.ease({
                    opacity: 0,
                    duration: FADE_TIME,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onStopped: () => overlay.destroy(),
                });
                return GLib.SOURCE_REMOVE;
            });
        }
        if (this._settings.get_string('theme-transition') !== '')
            this._settings.set_string('theme-transition', '');
    }

    // An image waiting for its fade (a new transition came first): removed at once
    _dropPendingFade() {
        if (this._fadeId)
            GLib.source_remove(this._fadeId);
        this._fadeId = 0;
        this._fading?.destroy();
        this._fading = null;
    }

    _clearTransition() {
        if (this._transitionId)
            GLib.source_remove(this._transitionId);
        this._transitionId = 0;
        this._dropPendingFade();
        this._covering = false;
        this._overlay?.destroy();
        this._overlay = null;
    }

    // Variant of the current style, otherwise the single file of an older install
    get variant() {
        return St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_DARK ? 'dark' : 'light';
    }

    get file() {
        return this._fileFor(this.variant);
    }

    _fileFor(variant) {
        const file = this._dir.get_child(`gnome-shell-${variant}.css`);
        return file.query_exists(null) ? file : this._dir.get_child('gnome-shell.css');
    }

    _read(file) {
        try {
            return new TextDecoder().decode(file.load_contents(null)[1]);
        } catch {
            return null;
        }
    }

    // The parsed theme of a stylesheet, like Main.loadTheme() builds it (GNOME's default
    // stylesheet, ours, then the extension stylesheets of the current theme); kept for later
    _themeFor(file, contents) {
        const current = St.ThemeContext.get_for_stage(global.stage).get_theme();
        const customs = current?.get_custom_stylesheets() ?? [];
        const cached = this._themes.get(file.get_path());
        if (cached && cached.contents === contents && sameFiles(cached.theme.get_custom_stylesheets(), customs))
            return cached.theme;
        const theme = new St.Theme({
            application_stylesheet: file,
            default_stylesheet: current?.default_stylesheet ?? null,
        });
        for (const custom of customs)
            theme.load_stylesheet(custom);
        this._themes.set(file.get_path(), {theme, contents});
        return theme;
    }

    // The other variant parsed in the background, so that the next switch is immediate
    _prepareOther() {
        if (this._prepareId)
            GLib.source_remove(this._prepareId);
        this._prepareId = GLib.timeout_add(GLib.PRIORITY_LOW, PREPARE_DELAY, () => {
            this._prepareId = 0;
            const file = this._fileFor(this.variant === 'dark' ? 'light' : 'dark');
            const contents = this._read(file);
            if (contents !== null && this.loaded) {
                try {
                    this._themeFor(file, contents);
                } catch (e) {
                    console.warn(`Material GNOME: ${file.get_path()}: ${e.message}`);
                }
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // One of our stylesheets is loaded (whatever the variant)
    get loaded() {
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        return theme?.application_stylesheet?.get_parent()?.equal(this._dir) ?? false;
    }

    _apply() {
        this._applyBms();
        const file = this.file;
        const contents = this._read(file);
        if (contents === null) {
            console.warn(`Material GNOME: theme not found (${file.get_path()})`);
            return;
        }
        if (this.loaded && this._loaded?.[0] === file.get_path() && this._loaded[1] === contents)
            return;
        this._loaded = [file.get_path(), contents];
        // Main keeps the path for its own reloads (Main.loadTheme)
        Main.setThemeStylesheet(file.get_path());
        let theme = null;
        try {
            theme = this._themeFor(file, contents);
        } catch (e) {
            console.warn(`Material GNOME: ${file.get_path()}: ${e.message}`);
        }
        if (theme)
            St.ThemeContext.get_for_stage(global.stage).set_theme(theme);
        else
            Main.loadTheme();
        this._prepareOther();
    }

    // Extension stylesheet (kept by Main.loadTheme from one theme to the next), reloaded if it changed.
    // It holds both styles: the material-light / material-dark class on uiGroup picks one, without
    // reloading a stylesheet when the style changes.
    _applyBms() {
        for (const v of ['light', 'dark'])
            Main.uiGroup[v === this.variant ? 'add_style_class_name' : 'remove_style_class_name'](`material-${v}`);
        const file = this._dir.get_child('gnome-shell-bms.css');
        let contents = null;
        try {
            contents = new TextDecoder().decode(file.load_contents(null)[1]);
        } catch {}
        if (this._bms?.[1] === contents)
            return;
        this._unloadBms();
        // The parsed variants hold the previous version: parsed again when used
        this._themes.clear();
        if (contents === null)
            return;
        try {
            St.ThemeContext.get_for_stage(global.stage).get_theme().load_stylesheet(file);
            this._bms = [file, contents];
        } catch (e) {
            console.warn(`Material GNOME: ${file.get_path()}: ${e.message}`);
        }
    }

    _unloadBms() {
        if (this._bms)
            St.ThemeContext.get_for_stage(global.stage).get_theme()?.unload_stylesheet(this._bms[0]);
        this._bms = null;
    }

    // Someone reloaded the shell theme without ours: put it back
    _keep() {
        if (!this.loaded && this.file.query_exists(null))
            this._queueReload();
    }

    _queueReload() {
        if (this._reloadId)
            GLib.source_remove(this._reloadId);
        this._reloadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELOAD_DELAY, () => {
            this._reloadId = 0;
            this._apply();
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._clearTransition();
        St.Settings.get().disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        this._monitor.cancel();
        if (this._reloadId)
            GLib.source_remove(this._reloadId);
        this._reloadId = 0;
        this._loaded = null;
        if (this._prepareId)
            GLib.source_remove(this._prepareId);
        this._prepareId = 0;
        this._themes.clear();
        this._unloadBms();
        Main.uiGroup.remove_style_class_name('material-light');
        Main.uiGroup.remove_style_class_name('material-dark');
        // Locked: the extension comes back on unlock, the theme stays meanwhile
        if (Main.sessionMode.isLocked)
            return;
        if (this.loaded) {
            Main.setThemeStylesheet(null);
            Main.loadTheme();
        }
    }
}
