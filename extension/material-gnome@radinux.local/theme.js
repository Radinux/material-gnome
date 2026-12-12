// Thème du shell Material You, lié à l'extension : chargé à l'activation, le thème par défaut de
// GNOME revient à la désactivation (comme le fait User Themes, sans passer par lui).
// - Le CSS est celui que matugen génère (~/.themes/Material-You/gnome-shell/gnome-shell.css) :
//   il est relu dès qu'il change (nouveau fond d'écran, mode clair/sombre).
// - Tant que l'extension est active, le thème est gardé si autre chose recharge celui du shell
//   (User Themes qui repasse au thème par défaut, par exemple).
// - Écran verrouillé : GNOME désactive les extensions, mais le thème reste (pas de clignotement).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const RELOAD_DELAY = 300; // ms : matugen écrit le fichier en plusieurs fois

export function stylesheetPath() {
    return GLib.build_filenamev([GLib.get_home_dir(), '.themes', 'Material-You', 'gnome-shell', 'gnome-shell.css']);
}

export class MaterialTheme {
    constructor() {
        this._file = Gio.File.new_for_path(stylesheetPath());
        this._reloadId = 0;
        this._monitor = this._file.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.connect('changed', () => this._queueReload());
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => this._keep(), this);
        this._apply();
    }

    get active() {
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        return theme?.application_stylesheet?.get_path() === this._file.get_path();
    }

    _apply() {
        if (!this._file.query_exists(null)) {
            console.warn(`Material GNOME : thème introuvable (${this._file.get_path()})`);
            return;
        }
        Main.setThemeStylesheet(this._file.get_path());
        Main.loadTheme();
    }

    // Quelqu'un a rechargé le thème du shell sans le nôtre : on le remet
    _keep() {
        if (!this.active && this._file.query_exists(null))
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
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        this._monitor.cancel();
        if (this._reloadId)
            GLib.source_remove(this._reloadId);
        this._reloadId = 0;
        // Verrouillage : l'extension revient au déverrouillage, le thème reste en attendant
        if (Main.sessionMode.isLocked)
            return;
        if (this.active) {
            Main.setThemeStylesheet(null);
            Main.loadTheme();
        }
    }
}
