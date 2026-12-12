// Material GNOME settings (dock, top bar, Alt+Tab), in the Extensions app.
// Strings are translated with gettext (po/, compiled by install.sh).
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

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
        behaviour.add(switchRow(settings, 'dock-quick-settings', _('Quick settings in the dock'),
            _('On the right of the dock, like on ChromeOS; the workspace indicator takes their place at the top')));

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
}
