// Material GNOME (extension) — companion of the Material You theme.
// - theme.js    : Material You shell theme, loaded while the extension is enabled (when disabled,
//                 GNOME's default theme comes back);
// then three independent parts, each with its own settings page:
// - panel.js    : top bar (attached bar when a window is maximized, active workspace dot);
// - dock.js     : floating ChromeOS-shelf-like dock (previews, drag and drop, quick settings);
// - switcher.js : Alt+Tab with large window thumbnails.
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {MaterialDock} from './dock.js';
import {MaterialPanel} from './panel.js';
import {MaterialSwitcher} from './switcher.js';
import {MaterialTheme} from './theme.js';

export default class MaterialGnomeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._theme = new MaterialTheme(this._settings);
        this._panel = new MaterialPanel(this._settings);
        this._dock = null;
        this._settings.connectObject('changed::dock-enabled', () => this._syncDock(), this);
        this._syncDock();
        this._switcher = new MaterialSwitcher(this._settings);
    }

    // The dock is created and removed live with its setting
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
