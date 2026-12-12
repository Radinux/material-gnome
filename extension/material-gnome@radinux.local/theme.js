// Thème du shell Material You, lié à l'extension : chargé à l'activation, le thème par défaut de
// GNOME revient à la désactivation (comme le fait User Themes, sans passer par lui).
// - matugen génère deux variantes (~/.themes/Material-You/gnome-shell/gnome-shell-{light,dark}.css) :
//   celle du style choisi (clair/sombre) est chargée, et change dès que le style change, comme le
//   thème de GNOME ; elles sont relues dès qu'elles changent (nouveau fond d'écran), mais seulement
//   si le contenu de celle en place a vraiment changé : recharger le thème restyle tout le shell
//   (matugen réécrit les deux variantes à chaque passage, souvent à l'identique).
//   Sans variantes (ancienne installation), gnome-shell.css.
// - Nos règles qui remplacent celles de Blur my Shell (gnome-shell-bms.css) sont chargées
//   comme feuille d'extension : St fait passer celles-ci avant le thème, un !important de Blur my Shell
//   battrait sinon toutes les nôtres (son voile sombre restait sur les menus clairs).
// - Tant que l'extension est active, le thème est gardé si autre chose recharge celui du shell
//   (User Themes qui repasse au thème par défaut, par exemple).
// - Écran verrouillé : GNOME désactive les extensions, mais le thème reste (pas de clignotement).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const RELOAD_DELAY = 300; // ms : matugen écrit les fichiers en plusieurs fois

export function themeDir() {
    return GLib.build_filenamev([GLib.get_home_dir(), '.themes', 'Material-You', 'gnome-shell']);
}

export class MaterialTheme {
    constructor() {
        this._dir = Gio.File.new_for_path(themeDir());
        this._reloadId = 0;
        this._loaded = null; // [chemin, contenu] de la feuille chargée
        this._bms = null;    // [Gio.File, contenu] de la feuille Blur my Shell chargée
        this._monitor = this._dir.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.connect('changed', (_m, file) => {
            if (file.get_basename().endsWith('.css'))
                this._queueReload();
        });
        St.Settings.get().connectObject('notify::color-scheme', () => this._apply(), this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('changed', () => this._keep(), this);
        this._apply();
    }

    // Variante du style choisi, sinon le fichier unique d'une ancienne installation
    get variant() {
        return St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_DARK ? 'dark' : 'light';
    }

    get file() {
        const variant = this._dir.get_child(`gnome-shell-${this.variant}.css`);
        return variant.query_exists(null) ? variant : this._dir.get_child('gnome-shell.css');
    }

    // Une de nos feuilles est chargée (quelle que soit la variante)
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
            console.warn(`Material GNOME : thème introuvable (${file.get_path()})`);
            return;
        }
        if (this.loaded && this._loaded?.[0] === file.get_path() && this._loaded[1] === contents)
            return;
        this._loaded = [file.get_path(), contents];
        Main.setThemeStylesheet(file.get_path());
        Main.loadTheme();
    }

    // Feuille d'extension (gardée par Main.loadTheme d'un thème à l'autre), rechargée si elle a changé.
    // Elle a les deux styles : la classe material-light / material-dark de uiGroup choisit, sans
    // recharger de feuille au changement de style.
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
            console.warn(`Material GNOME : ${file.get_path()} : ${e.message}`);
        }
    }

    _unloadBms() {
        if (this._bms)
            St.ThemeContext.get_for_stage(global.stage).get_theme()?.unload_stylesheet(this._bms[0]);
        this._bms = null;
    }

    // Quelqu'un a rechargé le thème du shell sans le nôtre : on le remet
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
        // Verrouillage : l'extension revient au déverrouillage, le thème reste en attendant
        if (Main.sessionMode.isLocked)
            return;
        if (this.loaded) {
            Main.setThemeStylesheet(null);
            Main.loadTheme();
        }
    }
}
