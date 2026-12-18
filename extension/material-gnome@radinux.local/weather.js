// Material GNOME: weather, a chip in the center island (icon, temperature) joined to the clock as
// one pill cut in two, and a card in its menu:
// - the place (a click opens GNOME Weather), when it was updated, a refresh button;
// - now: icon, temperature, condition; feels like, today's high and low on one line;
// - one strip: wind, humidity, the next sunrise or sunset;
// - the next 24 hours and the next 5 days (with their range of temperatures); the chance of
//   rain only when it is worth it (30 % and more).
// Kept light on purpose: what one looks at the weather for, the rest is in GNOME Weather.
// Data from Open-Meteo (open-meteo.com: free, no key; the place's coordinates are sent there),
// refreshed every 15 minutes, when the network comes back and when the menu opens on old data.
// The card is centered on the screen, as the clock menu.
// The place: the one picked in the settings (panel-weather-location), else GNOME Weather's.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {centeredReposition} from './panel.js';
import {reveal} from './reveal.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

// GNOME's place (GNOME Weather's), when libgweather is there (the shell uses it)
let GWeather = null;
try {
    GWeather = (await import('gi://GWeather?version=4.0')).default;
} catch (e) {
    console.debug(`Material GNOME weather: no libgweather (${e.message}), only a picked place`);
}

const ROLE = 'materialWeather';
const API = 'https://api.open-meteo.com/v1/forecast';
const REFRESH = 15 * 60;    // s, between updates
const RETRY = 2 * 60;       // s, after a failed update
const STALE = 10 * 60;      // s, data older than this is updated when the menu opens
const HOURS = 24;           // hours in the card
const DAYS = 5;             // days in the card
const RANGE_WIDTH = 64;     // px, a day's range of temperatures (within the days')
const CHANCE = 30;          // %, the chance of rain shown from
const WEATHER_APP = 'org.gnome.Weather.desktop';
const JOINED = 'material-weather-joined'; // on the clock, while the weather is next to it
const INNER = 8;            // px, the corners where the weather and the clock meet
const ICONS = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'icons']);

// An icon of the theme, or ours (a .svg in icons/)
function gicon(name) {
    return name.endsWith('.svg')
        ? new Gio.FileIcon({file: Gio.File.new_for_path(GLib.build_filenamev([ICONS, name]))})
        : new Gio.ThemedIcon({name});
}

// WMO weather codes (as Open-Meteo gives them): icon, icon at night, condition
const CONDITIONS = () => ({
    0: ['weather-clear-symbolic', 'weather-clear-night-symbolic', _('Clear')],
    1: ['weather-few-clouds-symbolic', 'weather-few-clouds-night-symbolic', _('Mainly clear')],
    2: ['weather-few-clouds-symbolic', 'weather-few-clouds-night-symbolic', _('Partly cloudy')],
    3: ['weather-overcast-symbolic', null, _('Overcast')],
    45: ['weather-fog-symbolic', null, _('Fog')],
    48: ['weather-fog-symbolic', null, _('Freezing fog')],
    51: ['weather-showers-scattered-symbolic', null, _('Light drizzle')],
    53: ['weather-showers-scattered-symbolic', null, _('Drizzle')],
    55: ['weather-showers-scattered-symbolic', null, _('Heavy drizzle')],
    56: ['weather-showers-scattered-symbolic', null, _('Freezing drizzle')],
    57: ['weather-showers-scattered-symbolic', null, _('Freezing drizzle')],
    61: ['weather-showers-symbolic', null, _('Light rain')],
    63: ['weather-showers-symbolic', null, _('Rain')],
    65: ['weather-showers-symbolic', null, _('Heavy rain')],
    66: ['weather-showers-symbolic', null, _('Freezing rain')],
    67: ['weather-showers-symbolic', null, _('Freezing rain')],
    71: ['weather-snow-symbolic', null, _('Light snow')],
    73: ['weather-snow-symbolic', null, _('Snow')],
    75: ['weather-snow-symbolic', null, _('Heavy snow')],
    77: ['weather-snow-symbolic', null, _('Snow grains')],
    80: ['weather-showers-scattered-symbolic', null, _('Light showers')],
    81: ['weather-showers-symbolic', null, _('Showers')],
    82: ['weather-showers-symbolic', null, _('Heavy showers')],
    85: ['weather-snow-symbolic', null, _('Snow showers')],
    86: ['weather-snow-symbolic', null, _('Heavy snow showers')],
    95: ['weather-storm-symbolic', null, _('Thunderstorm')],
    96: ['weather-storm-symbolic', null, _('Thunderstorm with hail')],
    99: ['weather-storm-symbolic', null, _('Thunderstorm with hail')],
});

function condition(code, isDay = true) {
    const [day, night, text] = CONDITIONS()[code] ?? ['weather-severe-alert-symbolic', null, _('Unknown')];
    return {icon: !isDay && night ? night : day, text};
}

// Units: picked, or from the locale (the few countries that measure in imperial)
function imperial(settings) {
    const units = settings.get_string('panel-weather-units');
    if (units !== 'auto')
        return units === 'imperial';
    const locale = GLib.get_language_names_with_category('LC_MEASUREMENT')[0] ?? '';
    return /_(US|LR|MM)\b/.test(locale);
}

function windDirection(degrees) {
    const points = [_('N'), _('NE'), _('E'), _('SE'), _('S'), _('SW'), _('W'), _('NW')];
    return points[Math.round(((degrees % 360) + 360) % 360 / 45) % 8];
}

// The place: picked in the settings, else GNOME Weather's (as the shell reads it)
function gnomeLocation() {
    if (!GWeather)
        return null;
    for (const schema of ['org.gnome.shell.weather', 'org.gnome.Weather']) {
        try {
            if (!Gio.SettingsSchemaSource.get_default().lookup(schema, true))
                continue;
            const [serialized] = new Gio.Settings({schema_id: schema}).get_value('locations').deepUnpack();
            const location = serialized ? GWeather.Location.get_world().deserialize(serialized) : null;
            if (location?.has_coords()) {
                const [latitude, longitude] = location.get_coords();
                return {name: location.get_city_name() ?? location.get_name(), latitude, longitude};
            }
        } catch (e) {
            console.debug(`Material GNOME weather: ${schema}: ${e.message}`);
        }
    }
    return null;
}

// One detail of the strip: an icon and a value, centered in its third
const Detail = GObject.registerClass(
class MaterialWeatherDetail extends St.BoxLayout {
    _init(icon, name) {
        super._init({style_class: 'material-weather-detail', x_expand: true, x_align: Clutter.ActorAlign.CENTER, accessible_name: name});
        this.icon = new St.Icon({style_class: 'material-weather-detail-icon', gicon: gicon(icon), y_align: Clutter.ActorAlign.CENTER});
        this.value = new St.Label({style_class: 'material-weather-detail-value', y_align: Clutter.ActorAlign.CENTER});
        this.add_child(this.icon);
        this.add_child(this.value);
    }
});

const WeatherIndicator = GObject.registerClass(
class MaterialWeatherIndicator extends PanelMenu.Button {
    _init(settings) {
        super._init(0.5, _('Weather'));
        this._settings = settings;
        this.add_style_class_name('material-weather');
        this._data = null;
        this._place = null;
        this._updated = 0;      // unix time of the last update
        this._failed = false;
        this._timeoutId = 0;
        this._cancellable = null;
        this._session = null;
        this.visible = false;

        // Chip: icon and temperature
        const chip = new St.BoxLayout({style_class: 'material-weather-chip', y_align: Clutter.ActorAlign.CENTER});
        this._chipIcon = new St.Icon({style_class: 'material-weather-chip-icon', y_align: Clutter.ActorAlign.CENTER});
        this._chipTemp = new St.Label({style_class: 'material-weather-chip-temp', y_align: Clutter.ActorAlign.CENTER});
        chip.add_child(this._chipIcon);
        chip.add_child(this._chipTemp);
        this.add_child(chip);

        this._buildCard();

        // Updates
        settings.connectObject(
            'changed::panel-weather-location', () => this.refresh(),
            'changed::panel-weather-units', () => this.refresh(),
            this);
        this._gnomeSettings = [];
        for (const schema of ['org.gnome.shell.weather', 'org.gnome.Weather']) {
            if (!Gio.SettingsSchemaSource.get_default().lookup(schema, true))
                continue;
            const gnome = new Gio.Settings({schema_id: schema});
            gnome.connectObject('changed::locations', () => {
                if (!this._settings.get_value('panel-weather-location').deepUnpack()[0])
                    this.refresh();
            }, this);
            this._gnomeSettings.push(gnome);
        }
        this._clockSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._clockSettings.connectObject('changed::clock-format', () => this._render(), this);
        this._network = Gio.NetworkMonitor.get_default();
        this._network.connectObject('network-changed', (_m, available) => {
            if (available && (this._failed || !this._data))
                this.refresh();
        }, this);
        this.menu.connect('open-state-changed', (_m, open) => {
            if (!open)
                return;
            if (GLib.get_real_time() / 1e6 - this._updated > STALE)
                this.refresh();
            else
                this._render(); // the next sunrise or sunset, the hours from now
        });
        // With the clock: one pill cut in two (the clock's half gets its inner corners)
        this.connect('notify::visible', () => this._joinClock());
        this.connect('notify::height', () => this._joinClock());
        this.connect('destroy', () => {
            this._stop();
            const clock = Main.panel.statusArea.dateMenu;
            clock?.remove_style_class_name(JOINED);
            if (clock?._clockDisplay)
                clock._clockDisplay.style = null;
        });
        this.refresh();
    }

    _buildCard() {
        this.menu.box.add_style_class_name('material-weather-menu');
        // Centered on the screen, as the clock menu (not under the chip, beside the clock)
        this.menu._boxPointer._reposition = centeredReposition;
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        item.add_style_class_name('material-weather-item');
        const card = new St.BoxLayout({style_class: 'material-weather-card', orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        // Scrolled when the screen is too short for it (the menu is kept within the work area)
        this._cardView = new St.ScrollView({
            style_class: 'material-weather-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            y_expand: true,
        });
        this._cardView.set_child(card);
        item.add_child(this._cardView);
        this.menu.addMenuItem(item);

        // Place (opens GNOME Weather), updated at, refresh
        const head = new St.BoxLayout({style_class: 'material-weather-head', x_expand: true});
        this._placeButton = new St.Button({style_class: 'material-weather-place', can_focus: true, x_expand: true});
        const placeBox = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        this._placeLabel = new St.Label({style_class: 'material-weather-place-name', x_align: Clutter.ActorAlign.START});
        this._updatedLabel = new St.Label({style_class: 'material-weather-updated', x_align: Clutter.ActorAlign.START});
        placeBox.add_child(this._placeLabel);
        placeBox.add_child(this._updatedLabel);
        this._placeButton.set_child(placeBox);
        this._placeButton.connect('clicked', () => {
            const app = Shell.AppSystem.get_default().lookup_app(WEATHER_APP);
            if (!app)
                return;
            this.menu.close();
            app.activate();
        });
        this._refreshButton = new St.Button({
            style_class: 'material-weather-refresh', can_focus: true, y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'view-refresh-symbolic'}), accessible_name: _('Refresh'),
        });
        this._refreshButton.connect('clicked', () => this.refresh());
        head.add_child(this._placeButton);
        head.add_child(this._refreshButton);
        card.add_child(head);

        // Now
        const now = new St.BoxLayout({style_class: 'material-weather-now', x_expand: true});
        this._nowIcon = new St.Icon({style_class: 'material-weather-now-icon', y_align: Clutter.ActorAlign.CENTER});
        this._nowTemp = new St.Label({style_class: 'material-weather-now-temp', y_align: Clutter.ActorAlign.CENTER});
        const nowText = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this._nowCondition = new St.Label({style_class: 'material-weather-now-condition'});
        this._nowDetail = new St.Label({style_class: 'material-weather-now-detail'});
        nowText.add_child(this._nowCondition);
        nowText.add_child(this._nowDetail);
        now.add_child(this._nowIcon);
        now.add_child(this._nowTemp);
        now.add_child(nowText);
        card.add_child(now);

        // One strip: wind, humidity, the next sunrise or sunset
        this._details = {
            wind: new Detail('weather-windy-symbolic', _('Wind')),
            humidity: new Detail('material-weather-humidity-symbolic.svg', _('Humidity')),
            sun: new Detail('daytime-sunset-symbolic', _('Sunset')),
        };
        const strip = new St.BoxLayout({style_class: 'material-weather-details', x_expand: true});
        strip.layout_manager.homogeneous = true; // three thirds
        for (const detail of Object.values(this._details))
            strip.add_child(detail);
        card.add_child(strip);

        // Next hours (scrolled sideways), next days
        // (one tonal block, as the days)
        this._hourly = new St.BoxLayout({style_class: 'material-weather-hours'});
        this._hourlyView = new St.ScrollView({
            style_class: 'material-weather-hours-scroll',
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER,
            x_expand: true,
        });
        this._hourlyView.set_child(this._hourly);
        // The wheel scrolls it sideways
        this._hourlyView.connect('scroll-event', (_v, event) => {
            const adjustment = this._hourlyView.hadjustment;
            const direction = event.get_scroll_direction();
            let delta = 0;
            if (direction === Clutter.ScrollDirection.SMOOTH) {
                const [dx, dy] = event.get_scroll_delta();
                delta = (Math.abs(dx) > Math.abs(dy) ? dx : dy) * adjustment.step_increment;
            } else if (direction === Clutter.ScrollDirection.UP || direction === Clutter.ScrollDirection.LEFT) {
                delta = -adjustment.step_increment;
            } else {
                delta = adjustment.step_increment;
            }
            adjustment.value += delta;
            return Clutter.EVENT_STOP;
        });
        card.add_child(this._hourlyView);
        this._daily = new St.BoxLayout({style_class: 'material-weather-days', orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        card.add_child(this._daily);

        card.add_child(new St.Label({style_class: 'material-weather-credit', text: _('Weather data by Open-Meteo.com'), x_align: Clutter.ActorAlign.CENTER}));
    }

    // Rounded ends at half the height (St scales every corner down when one is too large for the
    // size, so 999 px beside 4 px corners would make all of them square)
    _joinClock() {
        const clock = Main.panel.statusArea.dateMenu;
        const display = clock?._clockDisplay;
        if (!this.visible || !display) {
            clock?.remove_style_class_name(JOINED);
            if (display)
                display.style = null;
            this.style = null;
            return;
        }
        clock.add_style_class_name(JOINED);
        const radius = Math.ceil(Math.max(this.height, display.height) / 2) || 999;
        const style = `border-radius: ${radius}px ${INNER}px ${INNER}px ${radius}px;`;
        if (this.style !== style) {
            this.style = style;
            display.style = `border-radius: ${INNER}px ${radius}px ${radius}px ${INNER}px;`;
        }
    }

    get place() {
        return this._place;
    }

    // The place: picked in the settings, else GNOME Weather's
    _location() {
        const [name, latitude, longitude] = this._settings.get_value('panel-weather-location').deepUnpack();
        if (name)
            return {name, latitude, longitude};
        return gnomeLocation();
    }

    _url(location) {
        const params = {
            latitude: location.latitude.toFixed(4),
            longitude: location.longitude.toFixed(4),
            current: 'temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,' +
                'wind_speed_10m,wind_direction_10m',
            hourly: 'temperature_2m,weather_code,is_day,precipitation_probability',
            daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max',
            timezone: 'auto',
            timeformat: 'unixtime',
            forecast_days: `${DAYS}`,
            forecast_hours: `${HOURS}`,
        };
        if (imperial(this._settings))
            Object.assign(params, {temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch'});
        return `${API}?${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
    }

    // (Replaced in the tests)
    async _fetchJson(url) {
        this._session ??= new Soup.Session({timeout: 20, user_agent: 'Material GNOME (https://github.com/Radinux/material-gnome)'});
        const message = Soup.Message.new('GET', url);
        const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, this._cancellable);
        if (message.get_status() !== Soup.Status.OK)
            throw new Error(`HTTP ${message.get_status()}`);
        return JSON.parse(new TextDecoder().decode(bytes.get_data()));
    }

    _stop() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
        this._cancellable?.cancel();
        this._cancellable = null;
        this._session?.abort();
        this._session = null;
    }

    _schedule(seconds) {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timeoutId = 0;
            this.refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    async refresh() {
        const location = this._location();
        const place = location ? `${location.name}|${location.latitude}|${location.longitude}|${imperial(this._settings)}` : null;
        if (place !== this._placeKey) {
            this._data = null; // another place or other units: not the old one meanwhile
            this._placeKey = place;
        }
        this._place = location;
        this._cancellable?.cancel();
        if (!location) {
            this._schedule(REFRESH);
            this._render();
            return;
        }
        const cancellable = this._cancellable = new Gio.Cancellable();
        this._refreshButton.reactive = false;
        try {
            const data = await this._fetchJson(this._url(location));
            if (cancellable.is_cancelled())
                return;
            if (!data?.current || !data.hourly || !data.daily)
                throw new Error('incomplete answer');
            this._data = data;
            this._updated = GLib.get_real_time() / 1e6;
            this._failed = false;
            this._schedule(REFRESH);
        } catch (e) {
            if (cancellable.is_cancelled())
                return;
            console.warn(`Material GNOME weather: ${e.message}`);
            this._failed = true;
            this._schedule(RETRY);
        } finally {
            if (this._cancellable === cancellable) {
                this._cancellable = null;
                this._refreshButton.reactive = true;
            }
        }
        this._render();
    }

    // ----- Showing it -----
    _timeZone() {
        try {
            return this._data?.timezone ? GLib.TimeZone.new_identifier(this._data.timezone) ?? GLib.TimeZone.new_local() : GLib.TimeZone.new_local();
        } catch {
            return GLib.TimeZone.new_local();
        }
    }

    _time(unix, zone = this._timeZone(), hourOnly = false) {
        const time = GLib.DateTime.new_from_unix_utc(unix).to_timezone(zone);
        const twelve = this._clockSettings.get_string('clock-format') === '12h';
        if (twelve)
            return time.format(hourOnly ? '%l %p' : '%l:%M %p').trim();
        return time.format('%H:%M');
    }

    _temp(value) {
        return `${Math.round(value)}°`;
    }

    _render() {
        const data = this._data;
        reveal(this, !!data);
        if (!data)
            return;
        const speed = imperial(this._settings) ? _('mph') : _('km/h');
        const zone = this._timeZone();
        const now = GLib.get_real_time() / 1e6;
        const current = data.current;
        const {icon, text} = condition(current.weather_code, current.is_day);

        // Chip
        this._chipIcon.icon_name = icon;
        this._chipTemp.text = this._temp(current.temperature_2m);

        // Card: place, now
        this._placeLabel.text = this._place?.name ?? '';
        const updated = GLib.DateTime.new_from_unix_local(Math.round(this._updated)).format(
            this._clockSettings.get_string('clock-format') === '12h' ? '%l:%M %p' : '%H:%M').trim();
        this._updatedLabel.text = this._failed
            ? _('Could not update (data from %s)').format(updated)
            : _('Updated at %s').format(updated);
        this._nowIcon.icon_name = icon;
        this._nowTemp.text = this._temp(current.temperature_2m);
        this._nowCondition.text = text;
        const daily = data.daily;
        this._nowDetail.text = `${_('Feels like %s').format(this._temp(current.apparent_temperature))} · ` +
            `↑ ${this._temp(daily.temperature_2m_max[0])}  ↓ ${this._temp(daily.temperature_2m_min[0])}`;

        // Strip
        const d = this._details;
        d.wind.value.text = `${Math.round(current.wind_speed_10m)} ${speed} ${windDirection(current.wind_direction_10m)}`;
        d.humidity.value.text = `${Math.round(current.relative_humidity_2m)} %`;
        const events = [];
        daily.sunrise.forEach((time, i) => events.push([time, true], [daily.sunset[i], false]));
        const next = events.filter(([time]) => time > now).sort((a, b) => a[0] - b[0])[0];
        d.sun.visible = !!next;
        if (next) {
            d.sun.icon.icon_name = next[1] ? 'daytime-sunrise-symbolic' : 'daytime-sunset-symbolic';
            d.sun.accessible_name = next[1] ? _('Sunrise') : _('Sunset');
            d.sun.value.text = this._time(next[0], zone);
        }

        // Next hours (from the current one)
        this._hourly.destroy_all_children();
        const hourly = data.hourly;
        hourly.time.forEach((time, i) => {
            if (time + 3600 <= now)
                return;
            const hour = new St.BoxLayout({style_class: 'material-weather-hour', orientation: Clutter.Orientation.VERTICAL});
            const first = this._hourly.get_n_children() === 0;
            hour.add_child(new St.Label({
                style_class: 'material-weather-hour-time', x_align: Clutter.ActorAlign.CENTER,
                text: first ? _('Now') : this._time(time, zone, true),
            }));
            hour.add_child(new St.Icon({
                style_class: 'material-weather-hour-icon', x_align: Clutter.ActorAlign.CENTER,
                icon_name: condition(hourly.weather_code[i], hourly.is_day[i]).icon,
            }));
            hour.add_child(new St.Label({
                style_class: 'material-weather-hour-temp', x_align: Clutter.ActorAlign.CENTER,
                text: this._temp(hourly.temperature_2m[i]),
            }));
            const chance = hourly.precipitation_probability?.[i] ?? 0;
            hour.add_child(new St.Label({
                style_class: 'material-weather-chance', x_align: Clutter.ActorAlign.CENTER,
                text: chance >= CHANCE ? `${chance} %` : ' ',
            }));
            this._hourly.add_child(hour);
        });

        // Next days, with their range within the days'
        this._daily.destroy_all_children();
        const lows = daily.temperature_2m_min.slice(0, DAYS), highs = daily.temperature_2m_max.slice(0, DAYS);
        const low = Math.min(...lows), high = Math.max(...highs);
        daily.time.slice(0, DAYS).forEach((time, i) => {
            const row = new St.BoxLayout({style_class: 'material-weather-day', x_expand: true});
            let name;
            if (i === 0)
                name = _('Today');
            else if (i === 1)
                name = _('Tomorrow');
            else
                name = GLib.DateTime.new_from_unix_utc(time).to_timezone(zone).format('%A');
            name = name.charAt(0).toLocaleUpperCase() + name.slice(1); // "lundi" too
            row.add_child(new St.Label({style_class: 'material-weather-day-name', text: name, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
            const chance = daily.precipitation_probability_max?.[i] ?? 0;
            row.add_child(new St.Label({
                style_class: 'material-weather-chance', y_align: Clutter.ActorAlign.CENTER,
                text: chance >= CHANCE ? `${chance} %` : '',
            }));
            row.add_child(new St.Icon({
                style_class: 'material-weather-day-icon', y_align: Clutter.ActorAlign.CENTER,
                icon_name: condition(daily.weather_code[i], true).icon,
            }));
            row.add_child(new St.Label({style_class: 'material-weather-day-low', text: this._temp(lows[i]), y_align: Clutter.ActorAlign.CENTER}));
            const track = new St.Widget({
                style_class: 'material-weather-range', layout_manager: new Clutter.FixedLayout(),
                width: RANGE_WIDTH, y_align: Clutter.ActorAlign.CENTER,
            });
            const span = Math.max(high - low, 1);
            const x = Math.round((lows[i] - low) / span * RANGE_WIDTH);
            const width = Math.max(Math.round((highs[i] - lows[i]) / span * RANGE_WIDTH), 6);
            const fill = new St.Widget({style_class: 'material-weather-range-fill'});
            fill.set_position(Math.min(x, RANGE_WIDTH - width), 0);
            fill.set_width(width);
            track.add_child(fill);
            row.add_child(track);
            row.add_child(new St.Label({style_class: 'material-weather-day-high', text: this._temp(highs[i]), y_align: Clutter.ActorAlign.CENTER}));
            this._daily.add_child(row);
        });
    }
});

// The chip lives in the center island, just before the clock, while its setting is on
export class MaterialWeather {
    constructor(settings) {
        this._settings = settings;
        this._indicator = null;
        settings.connectObject('changed::panel-weather', () => this._sync(), this);
        this._sync();
    }

    get indicator() {
        return this._indicator;
    }

    _sync() {
        const on = this._settings.get_boolean('panel-weather');
        if (on && !this._indicator) {
            this._indicator = new WeatherIndicator(this._settings);
            const center = Main.panel._centerBox;
            const clock = Main.panel.statusArea.dateMenu?.container;
            const index = clock?.get_parent() === center ? center.get_children().indexOf(clock) : 0;
            Main.panel.addToStatusArea(ROLE, this._indicator, index, 'center');
        } else if (!on && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._indicator?.destroy();
        this._indicator = null;
    }
}
