// Material GNOME settings (dock, top bar with media and weather, Alt+Tab, tiling), in the Extensions app.
// Strings are translated with gettext (po/, compiled by install.sh).
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup?version=3.0';
import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const TILING_ASSISTANT = 'tiling-assistant@leleat-on-github';
const GEOCODING = 'https://geocoding-api.open-meteo.com/v1/search';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

// GNOME Weather's place (what the weather shows when none is picked), if libgweather is there
async function gnomePlace() {
    try {
        const {default: GWeather} = await import('gi://GWeather?version=4.0');
        for (const schema of ['org.gnome.shell.weather', 'org.gnome.Weather']) {
            if (!Gio.SettingsSchemaSource.get_default().lookup(schema, true))
                continue;
            const [serialized] = new Gio.Settings({schema_id: schema}).get_value('locations').deepUnpack();
            const location = serialized ? GWeather.Location.get_world().deserialize(serialized) : null;
            if (location)
                return location.get_city_name() ?? location.get_name();
        }
    } catch (e) {
        console.debug(`Material GNOME prefs: GNOME Weather's place: ${e.message}`);
    }
    return null;
}

// Translated when the window is built (gettext is ready by then)
const INTELLIHIDE = () => [
    ['any', _('Any window'), _('The dock hides as soon as a window touches it')],
    ['focused', _('The focused window'), _('Only the window in use hides it')],
];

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
// A choice among values of a string key: [value, label, subtitle] each
function choiceRow(settings, key, title, choices) {
    const row = new Adw.ComboRow({title, model: Gtk.StringList.new(choices.map(([, label]) => label))});
    const sync = () => {
        const index = Math.max(choices.findIndex(([value]) => value === settings.get_string(key)), 0);
        if (row.selected !== index)
            row.selected = index;
        row.subtitle = choices[index][2];
    };
    row.connect('notify::selected', () => {
        const [value] = choices[row.selected] ?? choices[0];
        if (settings.get_string(key) !== value)
            settings.set_string(key, value);
    });
    settings.connect(`changed::${key}`, sync);
    sync();
    return row;
}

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
        const autohide = choiceRow(settings, 'dock-autohide', _('Auto-hide'), modes);
        behaviour.add(autohide);
        const windows = choiceRow(settings, 'dock-intellihide-windows', _('Windows that hide it'), INTELLIHIDE());
        const syncWindows = () => (windows.sensitive = settings.get_string('dock-autohide') === 'intellihide');
        settings.connect('changed::dock-autohide', syncWindows);
        syncWindows();
        behaviour.add(windows);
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
        g.add(choiceRow(settings, 'panel-style', _('Style'), [
            ['auto', _('Automatic'), _('Islands, a full bar behind them while a window is maximized')],
            ['islands', _('Islands'), _('Always floating islands')],
            ['full', _('Full bar'), _('Always a bar from edge to edge behind the islands')]]));
        g.add(switchRow(settings, 'panel-media', _('Media controls'),
            _('After the clock while something plays: cover, title, controls; the rest in its menu')));
        const lyrics = switchRow(settings, 'panel-media-lyrics', _('Lyrics'),
            _('Synced lyrics in its menu, from lrclib.net (the song title and artist are sent there)'));
        settings.bind('panel-media', lyrics, 'sensitive', Gio.SettingsBindFlags.GET);
        g.add(lyrics);
        this._weatherGroup(page, settings);
        return page;
    }

    // Weather: on/off, units, the place (GNOME Weather's, or one searched for, the results under the search)
    _weatherGroup(page, settings) {
        const g = group(page, _('Weather'),
            _('Joined to the clock: icon and temperature; details, next hours and days in its menu. ' +
              'From Open-Meteo.com (the place\'s coordinates are sent there).'), settings);
        g.add(switchRow(settings, 'panel-weather', _('Show the weather')));
        // The rows below, in the same group, usable while the weather is on
        const rows = {
            add: row => {
                settings.bind('panel-weather', row, 'sensitive', Gio.SettingsBindFlags.GET);
                g.add(row);
            },
            remove: row => g.remove(row),
        };

        // Units
        const units = [['auto', _('Automatic'), _('From the language and region')],
            ['metric', _('Metric'), '°C, km/h, mm, hPa'],
            ['imperial', _('Imperial'), '°F, mph, in, inHg']];
        const unitsRow = choiceRow(settings, 'panel-weather-units', _('Units'), units);
        rows.add(unitsRow);

        // The place
        const place = new Adw.ActionRow({title: _('Place')});
        const gnome = new Gtk.Button({label: _('Use GNOME Weather\'s'), valign: Gtk.Align.CENTER});
        gnome.add_css_class('flat');
        gnome.connect('clicked', () => settings.set_value('panel-weather-location', new GLib.Variant('(sdd)', ['', 0, 0])));
        place.add_suffix(gnome);
        rows.add(place);
        let gnomeName = null;
        const syncPlace = () => {
            const [name] = settings.get_value('panel-weather-location').deepUnpack();
            gnome.visible = !!name;
            if (name)
                place.subtitle = name;
            else if (gnomeName)
                place.subtitle = _('GNOME Weather\'s: %s').format(gnomeName);
            else
                place.subtitle = _('GNOME Weather\'s (none yet: open GNOME Weather, or search below)');
        };
        settings.connect('changed::panel-weather-location', syncPlace);
        syncPlace();
        gnomePlace().then(name => {
            gnomeName = name;
            syncPlace();
        });

        // Search (Open-Meteo's geocoding), the results under it
        const search = new Adw.EntryRow({title: _('Search for a city'), show_apply_button: true});
        rows.add(search);
        let results = [];
        let session = null;
        const clear = () => {
            for (const row of results)
                rows.remove(row);
            results = [];
        };
        const show = (title, subtitle = '', onPick = null) => {
            const row = new Adw.ActionRow({title, subtitle, activatable: !!onPick});
            if (onPick) {
                row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
                row.connect('activated', onPick);
            }
            rows.add(row);
            results.push(row);
        };
        const find = async () => {
            const text = search.text.trim();
            clear();
            if (!text)
                return;
            const language = (GLib.get_language_names()[0] ?? 'en').slice(0, 2);
            const url = `${GEOCODING}?name=${encodeURIComponent(text)}&count=8&language=${encodeURIComponent(language)}&format=json`;
            try {
                session ??= new Soup.Session({timeout: 20, user_agent: 'Material GNOME (https://github.com/Radinux/material-gnome)'});
                const message = Soup.Message.new('GET', url);
                const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);
                if (message.get_status() !== Soup.Status.OK)
                    throw new Error(`HTTP ${message.get_status()}`);
                const found = JSON.parse(new TextDecoder().decode(bytes.get_data())).results ?? [];
                clear();
                if (!found.length)
                    show(_('No city found'));
                for (const city of found) {
                    const where = [city.admin1, city.country].filter(Boolean).join(', ');
                    show(city.name, where, () => {
                        settings.set_value('panel-weather-location',
                            new GLib.Variant('(sdd)', [city.name, city.latitude, city.longitude]));
                        search.text = '';
                        clear();
                    });
                }
            } catch (e) {
                clear();
                show(_('The search failed'), e.message);
            }
        };
        search.connect('apply', () => find());
        search.connect('entry-activated', () => find());

    }

    // ----- Alt+Tab -----
    _altTabPage(settings) {
        const page = new Adw.PreferencesPage({title: _('Alt+Tab'), icon_name: 'focus-windows-symbolic'});
        const main = group(page, null, _('The windows as a deck of cards, shuffled by Tab (Alt+Tab, Super+Tab)'), settings);
        main.add(switchRow(settings, 'alttab-enabled', _('Window previews'),
            _('Otherwise, the GNOME app switcher')));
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
