// Material GNOME (extension) — companion of the Material You theme.
// - theme.js    : Material You shell theme, loaded while the extension is enabled (when disabled,
//                 GNOME's default theme comes back);
// then four independent parts, each with its own settings page:
// - popups.js   : popups (quick settings, clock, media, menus) unfold from their button;
// - panel.js    : top bar (attached bar when a window is maximized, active workspace dot);
//                 media.js: media controls in its center island;
//                 weather.js: weather in its center island (Open-Meteo);
//                 warmup.js: popups, previews, Alt+Tab and the layout picker drawn once ahead (no stutter the first time);
// - dock.js     : floating ChromeOS-shelf-like dock (previews, drag and drop, quick settings);
// - switcher.js : Alt+Tab with large window thumbnails;
// - tiling.js   : window tiling (edges, layout picker under the center island, Super+arrows).
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {MaterialDock} from './dock.js';
import {MaterialMedia} from './media.js';
import {MaterialPanel} from './panel.js';
import {MaterialPopups} from './popups.js';
import {MaterialSwitcher} from './switcher.js';
import {MaterialTheme} from './theme.js';
import {MaterialTiling} from './tiling.js';
import {MaterialWarmup} from './warmup.js';
import {MaterialWeather} from './weather.js';

export default class MaterialGnomeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._theme = new MaterialTheme(this._settings);
        this._popups = new MaterialPopups();
        this._panel = new MaterialPanel(this._settings);
        this._dock = null;
        this._settings.connectObject('changed::dock-enabled', () => this._syncDock(), this);
        this._syncDock();
        this._switcher = new MaterialSwitcher(this._settings);
        // Newest parts: if one fails, the rest of the extension still works
        try {
            this._tiling = new MaterialTiling(this._settings);
        } catch (e) {
            console.error(`Material GNOME: tiling disabled: ${e}\n${e.stack}`);
            this._tiling = null;
        }
        try {
            this._media = new MaterialMedia(this._settings);
        } catch (e) {
            console.error(`Material GNOME: media controls disabled: ${e}\n${e.stack}`);
            this._media = null;
        }
        try {
            this._weather = new MaterialWeather(this._settings);
        } catch (e) {
            console.error(`Material GNOME: weather disabled: ${e}\n${e.stack}`);
            this._weather = null;
        }
        // Last: the popups drawn once ahead, their first opening no longer stutters
        this._warmup = new MaterialWarmup(() => [this._dock, this._switcher, this._tiling]);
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
        this._warmup?.destroy();
        this._warmup = null;
        this._weather?.destroy();
        this._weather = null;
        this._media?.destroy();
        this._media = null;
        this._tiling?.destroy();
        this._tiling = null;
        this._switcher?.destroy();
        this._switcher = null;
        this._dock?.destroy();
        this._dock = null;
        this._panel?.destroy();
        this._panel = null;
        this._popups?.destroy();
        this._popups = null;
        this._theme?.destroy();
        this._theme = null;
        this._settings = null;
    }
}
