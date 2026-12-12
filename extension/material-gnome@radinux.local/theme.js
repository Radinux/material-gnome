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
// - Locked screen: GNOME disables extensions, but the theme stays (no flicker).
// - Palette change: one crossfade. material-you-gnome prepares everything first (palette, icons,
//   cursors), then writes "start" to the theme-transition key: the screen is covered with a still
//   image of itself, "ready" is answered, the service switches the shell theme, accent, GTK3 theme,
//   icons and cursors underneath, then writes "end": the theme is reloaded at once and the image
//   fades out. Without it, the shell, the apps, the icons and the cursor changed one after the other.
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
        this._monitor = this._dir.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.connect('changed', (_m, file) => {
            if (file.get_basename().endsWith('.css'))
                this._queueReload();
        });
        St.Settings.get().connectObject('notify::color-scheme', () => this._apply(), this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => this._keep(), this);
        this._settings.connectObject('changed::theme-transition', () => this._onTransition(), this);
        if (this._settings.get_string('theme-transition'))
            this._settings.set_string('theme-transition', ''); // left over from a previous session
        this._apply();
    }

    _onTransition() {
        const state = this._settings.get_string('theme-transition');
        if (state === 'start')
            this._cover().catch(e => console.warn(`Material GNOME: ${e.message}`));
        else if (state === 'end')
            this._uncover();
    }

    // Still image of the screen on top of everything (the pointer stays live above it)
    async _cover() {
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
        this._transitionId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TRANSITION_TIMEOUT, () => {
            this._transitionId = 0;
            this._uncover();
            return GLib.SOURCE_REMOVE;
        });
        if (this._settings.get_string('theme-transition') === 'start')
            this._settings.set_string('theme-transition', 'ready');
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
        const variant = this._dir.get_child(`gnome-shell-${this.variant}.css`);
        return variant.query_exists(null) ? variant : this._dir.get_child('gnome-shell.css');
    }

    // One of our stylesheets is loaded (whatever the variant)
    get loaded() {
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        return theme?.application_stylesheet?.get_parent()?.equal(this._dir) ?? false;
    }

    _apply() {
        this._applyBms();
        const file = this.file;
        let contents;
        try {
            contents = new TextDecoder().decode(file.load_contents(null)[1]);
        } catch {
            console.warn(`Material GNOME: theme not found (${file.get_path()})`);
            return;
        }
        if (this.loaded && this._loaded?.[0] === file.get_path() && this._loaded[1] === contents)
            return;
        this._loaded = [file.get_path(), contents];
        Main.setThemeStylesheet(file.get_path());
        Main.loadTheme();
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
