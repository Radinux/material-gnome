// Material GNOME on the login screen. GDM runs GNOME Shell in its "gdm" session mode as the gdm user:
// install.sh copies this extension to /usr/share/gnome-shell/extensions and enables it for GDM
// (/etc/dconf/db/gdm.d). It loads the stylesheet that material-you-gnome writes to THEME_DIR (owned by
// the user who installed Material GNOME, so the colors follow the wallpaper without root).
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const THEME_DIR = '/usr/local/share/material-gnome/gdm';

export default class MaterialGnomeGdm extends Extension {
    enable() {
        const dir = GLib.getenv('MATERIAL_GNOME_GDM_DIR') ?? THEME_DIR;
        const css = GLib.build_filenamev([dir, 'gnome-shell.css']);
        if (!GLib.file_test(css, GLib.FileTest.EXISTS)) {
            console.warn(`Material GNOME: ${css} not found, keeping the default theme`);
            return;
        }
        Main.setThemeStylesheet(css);
        Main.loadTheme();
        this._loaded = true;
    }

    disable() {
        if (!this._loaded)
            return;
        Main.setThemeStylesheet(null);
        Main.loadTheme();
        this._loaded = false;
    }
}
