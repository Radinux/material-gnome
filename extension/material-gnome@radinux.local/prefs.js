// Material GNOME settings (dock, top bar, Alt+Tab, tiling), in the Extensions app.
// Strings are translated with gettext (po/, compiled by install.sh).
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const TILING_ASSISTANT = 'tiling-assistant@leleat-on-github';

// Translated when the window is built (gettext is ready by then)
const AUTOHIDE = () => [
    ['never', _('Never'), _('Maximized windows stop above the dock')],
    ['intellihide', _('When a window overlaps it'), _('It comes back when the pointer reaches the bottom of the screen')],
    ['always', _('Always'), _('It appears when the pointer reaches the bottom of the screen')],
];

function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function spinRow(settings, key, title, subtitle, min, max, step) {
    const row = Adw.SpinRow.new_with_range(min, max, step);
    row.set({title, subtitle});
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

// Group whose rows are only sensitive when `key` is true (dock or Alt+Tab enabled)
function group(page, title, description, settings, key = null) {
    const g = new Adw.PreferencesGroup({title, description});
    page.add(g);
    if (key)
        settings.bind(key, g, 'sensitive', Gio.SettingsBindFlags.GET);
    return g;
}

export default class MaterialGnomePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(640, 760);
        window.add(this._dockPage(settings));
        window.add(this._panelPage(settings));
        window.add(this._altTabPage(settings));
        window.add(this._tilingPage(settings));
    }

    // ----- Dock -----
    _dockPage(settings) {
        const page = new Adw.PreferencesPage({title: _('Dock'), icon_name: 'view-app-grid-symbolic'});
        const modes = AUTOHIDE();

        const main = group(page, null, _('Floating dock at the bottom of the screen, like the ChromeOS shelf'), settings);
        main.add(switchRow(settings, 'dock-enabled', _('Show the dock')));

        const behaviour = group(page, _('Behavior'), null, settings, 'dock-enabled');
        const autohide = new Adw.ComboRow({
            title: _('Auto-hide'),
            model: Gtk.StringList.new(modes.map(([, label]) => label)),
        });
        const syncAutohide = () => {
            const index = modes.findIndex(([value]) => value === settings.get_string('dock-autohide'));
            if (index >= 0 && autohide.selected !== index)
                autohide.selected = index;
            autohide.subtitle = modes[Math.max(index, 0)][2];
        };
        autohide.connect('notify::selected', () => {
            const [value] = modes[autohide.selected] ?? modes[0];
            if (settings.get_string('dock-autohide') !== value)
                settings.set_string('dock-autohide', value);
        });
        settings.connect('changed::dock-autohide', syncAutohide);
        syncAutohide();
        behaviour.add(autohide);
        behaviour.add(switchRow(settings, 'dock-show-in-overview', _('Visible in the overview')));
        behaviour.add(switchRow(settings, 'dock-show-running', _('Running apps that are not pinned'),
            _('Show them after the favorites')));
        behaviour.add(switchRow(settings, 'dock-isolate-workspaces', _('Separate workspaces'),
            _('Only the apps open on the current workspace; a click opens a new window there')));

        const look = group(page, _('Appearance'), null, settings, 'dock-enabled');
        look.add(spinRow(settings, 'dock-icon-size', _('Icon size'), _('In pixels'), 24, 96, 4));
        look.add(spinRow(settings, 'dock-icon-padding', _('Icon padding'),
            _('In pixels, around each icon (hover area)'), 0, 16, 1));
        look.add(spinRow(settings, 'dock-padding', _('Dock padding'),
            _('In pixels, between the edge of the dock and the icons'), 0, 24, 1));
        look.add(spinRow(settings, 'dock-radius', _('Corner radius'), _('In pixels; 60 = pill'), 0, 60, 2));

        const use = group(page, _('Hover and click'), null, settings, 'dock-enabled');
        use.add(switchRow(settings, 'dock-previews', _('Window previews on hover')));
        const delay = spinRow(settings, 'dock-preview-delay', _('Delay before previews'),
            _('In milliseconds'), 0, 2000, 50);
        settings.bind('dock-previews', delay, 'sensitive', Gio.SettingsBindFlags.GET);
        use.add(delay);
        use.add(switchRow(settings, 'dock-click-minimize', _('Minimize the active app on click'),
            _('Otherwise clicking leaves it in front')));
        return page;
    }

    // ----- Top bar -----
    _panelPage(settings) {
        const page = new Adw.PreferencesPage({title: _('Top bar'), icon_name: 'focus-top-bar-symbolic'});
        const g = group(page, null, _('Floating Material You islands at the top of the screen'), settings);
        g.add(switchRow(settings, 'panel-attach-maximized', _('Attach the bar to the edge'),
            _('When a window is maximized, the islands merge into a full-width bar')));
        g.add(switchRow(settings, 'panel-media', _('Media controls'),
            _('After the clock while something plays: cover, title, controls; the rest in its menu')));
        const lyrics = switchRow(settings, 'panel-media-lyrics', _('Lyrics'),
            _('Synced lyrics in its menu, from lrclib.net (the song title and artist are sent there)'));
        settings.bind('panel-media', lyrics, 'sensitive', Gio.SettingsBindFlags.GET);
        g.add(lyrics);
        return page;
    }

    // ----- Alt+Tab -----
    _altTabPage(settings) {
        const page = new Adw.PreferencesPage({title: _('Alt+Tab'), icon_name: 'focus-windows-symbolic'});
        const main = group(page, null, _('Window switcher with large thumbnails (Alt+Tab, Super+Tab)'), settings);
        main.add(switchRow(settings, 'alttab-enabled', _('Window previews'),
            _('Otherwise, the GNOME app switcher')));
        const look = group(page, _('Appearance'), null, settings, 'alttab-enabled');
        look.add(spinRow(settings, 'alttab-radius', _('Corner radius'), _('In pixels'), 0, 48, 2));
        look.add(spinRow(settings, 'alttab-padding', _('Padding'), _('In pixels'), 0, 32, 1));
        return page;
    }

    // ----- Tiling -----
    _tilingPage(settings) {
        const page = new Adw.PreferencesPage({title: _('Tiling'), icon_name: 'view-grid-symbolic'});
        const main = group(page, null,
            _('Drag a window to an edge or a corner of the screen, or to the center island of the top bar to pick a layout'),
            settings);
        main.add(switchRow(settings, 'tiling-enabled', _('Tile windows')));
        // tiling-mode is a string: floating / auto
        const auto = new Adw.SwitchRow({
            title: _('Auto-tiling'),
            subtitle: _('Every window takes a place: a new window splits the focused one in two'),
        });
        const syncAuto = () => {
            const on = settings.get_string('tiling-mode') === 'auto';
            if (auto.active !== on)
                auto.active = on;
        };
        auto.connect('notify::active', () => {
            const value = auto.active ? 'auto' : 'floating';
            if (settings.get_string('tiling-mode') !== value)
                settings.set_string('tiling-mode', value);
        });
        settings.connect('changed::tiling-mode', syncAuto);
        syncAuto();
        settings.bind('tiling-enabled', auto, 'sensitive', Gio.SettingsBindFlags.GET);
        main.add(auto);
        const indicator = switchRow(settings, 'tiling-indicator', _('Icon in the top bar'),
            _('To switch between floating and auto-tiling'));
        settings.bind('tiling-enabled', indicator, 'sensitive', Gio.SettingsBindFlags.GET);
        main.add(indicator);
        // Tiling Assistant keeps the job while it is enabled (two tilers would fight)
        const assistant = new Adw.ActionRow({
            title: _('Tiling Assistant is enabled'),
            subtitle: _('Material GNOME tiling waits until it is turned off'),
        });
        assistant.add_prefix(new Gtk.Image({icon_name: 'dialog-warning-symbolic'}));
        const shell = new Gio.Settings({schema_id: 'org.gnome.shell'});
        const syncAssistant = () => {
            assistant.visible = shell.get_strv('enabled-extensions').includes(TILING_ASSISTANT) &&
                !shell.get_strv('disabled-extensions').includes(TILING_ASSISTANT) &&
                !shell.get_boolean('disable-user-extensions');
        };
        shell.connect('changed', syncAssistant);
        syncAssistant();
        main.add(assistant);

        const behaviour = group(page, _('Behavior'), null, settings, 'tiling-enabled');
        behaviour.add(switchRow(settings, 'tiling-layout-picker', _('Layout picker'),
            _('Slides out from under the center island while a window is dragged')));
        behaviour.add(switchRow(settings, 'tiling-snap-assist', _('Fill the free space'),
            _('After a tile, pick another window for the rest of the screen')));
        behaviour.add(spinRow(settings, 'tiling-gap', _('Gap'),
            _('In pixels, around and between tiled windows; 8 lines them up with the islands'), 0, 32, 1));

        const keys = group(page, _('Shortcuts'), null, settings, 'tiling-enabled');
        for (const [accel, what] of [
            ['Super+← →', _('Left or right half; from the other half, back to its own size')],
            ['Super+↑', _('Maximize, or the top half of a tiled column')],
            ['Super+↓', _('Back to its own size, the bottom half of a tiled column, or minimize')],
            [_('Super+numpad'), _('Halves, quarters (1 3 7 9) and maximize (5)')],
            ['Super+Y', _('Floating or auto-tiling')],
            ['Super+← → ↑ ↓', _('In auto-tiling: swap with the neighboring window')],
        ]) {
            const row = new Adw.ActionRow({title: what});
            row.add_suffix(new Gtk.Label({label: accel, css_classes: ['dim-label']}));
            keys.add(row);
        }
        return page;
    }
}
