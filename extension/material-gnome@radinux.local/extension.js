// Material GNOME (extension) — compagnon du thème Material You.
// - theme.js    : thème du shell Material You, chargé tant que l'extension est active (désactivée,
//                 le thème par défaut de GNOME revient) ;
// puis trois parties indépendantes, chacune avec sa page de réglages :
// - panel.js    : barre du haut (barre collée quand une fenêtre est maximisée, point de l'espace actif) ;
// - dock.js     : dock flottant façon étagère ChromeOS (aperçus, glisser-déposer, réglages rapides) ;
// - switcher.js : Alt+Tab à grandes miniatures des fenêtres.
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {MaterialDock} from './dock.js';
import {MaterialPanel} from './panel.js';
import {MaterialSwitcher} from './switcher.js';
import {MaterialTheme} from './theme.js';

export default class MaterialGnomeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._theme = new MaterialTheme();
        this._panel = new MaterialPanel(this._settings);
        this._dock = null;
        this._settings.connectObject('changed::dock-enabled', () => this._syncDock(), this);
        this._syncDock();
        this._switcher = new MaterialSwitcher(this._settings);
    }

    // Le dock se crée et se retire en direct avec son réglage
    _syncDock() {
        const enabled = this._settings.get_boolean('dock-enabled');
        if (enabled && !this._dock) {
            this._dock = new MaterialDock(this._settings);
        } else if (!enabled && this._dock) {
            this._dock.destroy();
            this._dock = null;
        }
    }

    disable() {
        this._settings.disconnectObject(this);
        this._switcher?.destroy();
        this._switcher = null;
        this._dock?.destroy();
        this._dock = null;
        this._panel?.destroy();
        this._panel = null;
        this._theme?.destroy();
        this._theme = null;
        this._settings = null;
    }
}
