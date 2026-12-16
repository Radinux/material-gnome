// Media controls in the center island of the top bar (setting panel-media), for every MPRIS player
// on the session bus:
// - a chip after the clock while something plays or is paused: round cover, title · artist,
//   previous / play-pause / next;
// - its menu, a card in the cover's colors: large cover, title, artist, album (a click raises the
//   app), synced lyrics from lrclib.net when turned on (panel-media-lyrics), progress (seekable),
//   shuffle · previous / play-pause / next · repeat, the app and its volume, the other players.
// The player shown is the last one that started playing (or the one picked in the menu).
// Players are followed here rather than with GNOME's list (ui/mpris.js), which drops for good a
// player whose properties it could not read when it appeared (some take their bus name before
// exporting their objects: a Java player, for one).
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {reveal} from './reveal.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Gio.DBusConnection.prototype, 'call');

const ROLE = 'materialMedia';
const PLAYER_PATH = '/org/mpris/MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const ROOT_IFACE = 'org.mpris.MediaPlayer2';
const PREFIX = 'org.mpris.MediaPlayer2.';
const RETRY = 1000; // ms, properties asked again while a player does not answer yet
const RETRIES = 15;
const COVER_DIR = GLib.build_filenamev([GLib.get_user_cache_dir(), 'material-gnome', 'covers']);
const COVER_KEEP = 40; // covers kept in the cache
const TICK = 1000;     // ms, position asked while the menu is open
const LYRICS_TICK = 200;      // ms, progress and lyrics follow the estimated position in between
const LYRICS_AHEAD = 200000;  // µs, a line is highlighted that much before it is sung
const ICONS = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'icons']);

const unpack = v => v instanceof GLib.Variant ? v.deepUnpack() : v;

function time(us) {
    if (!(us >= 0))
        return '';
    const s = Math.floor(us / 1000000);
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// One player: its properties (read with GetAll, then kept up to date with PropertiesChanged)
const Player = GObject.registerClass({
    Signals: {'changed': {}},
}, class MaterialMediaPlayer extends GObject.Object {
    _init(busName, owner) {
        super._init();
        this.busName = busName;
        this._props = {};
        this._root = {};
        this._retries = 0;
        this._retryId = 0;
        this._cancellable = new Gio.Cancellable();
        this._signalId = Gio.DBus.session.signal_subscribe(owner, 'org.freedesktop.DBus.Properties',
            'PropertiesChanged', PLAYER_PATH, null, Gio.DBusSignalFlags.NONE,
            (connection, sender, path, iface, signal, params) => this._onChanged(...params.deepUnpack()));
        this._refresh();
    }

    async _getAll(iface) {
        const reply = await Gio.DBus.session.call(this.busName, PLAYER_PATH, 'org.freedesktop.DBus.Properties',
            'GetAll', new GLib.Variant('(s)', [iface]), new GLib.VariantType('(a{sv})'),
            Gio.DBusCallFlags.NONE, 2000, this._cancellable);
        return reply.recursiveUnpack()[0];
    }

    async _refresh() {
        try {
            this._props = await this._getAll(PLAYER_IFACE);
            this._root = await this._getAll(ROOT_IFACE).catch(() => ({}));
            this._retries = 0;
            this.emit('changed');
        } catch (e) {
            if (this._cancellable.is_cancelled())
                return;
            // Not exported yet: asked again
            if (this._retries++ < RETRIES && !this._retryId) {
                this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RETRY, () => {
                    this._retryId = 0;
                    this._refresh();
                    return GLib.SOURCE_REMOVE;
                });
            }
        }
    }

    _onChanged(iface, changed, invalidated) {
        if (iface === ROOT_IFACE) {
            for (const [key, value] of Object.entries(changed))
                this._root[key] = value.recursiveUnpack();
            return;
        }
        if (iface !== PLAYER_IFACE)
            return;
        for (const [key, value] of Object.entries(changed))
            this._props[key] = value.recursiveUnpack();
        // Invalidated values, or a player first heard of through its changes: everything read again
        if (invalidated.length || !('CanGoNext' in this._props))
            this._refresh();
        this.emit('changed');
    }

    get _metadata() {
        return this._props.Metadata ?? {};
    }

    get status() {
        return this._props.PlaybackStatus ?? '';
    }

    get trackTitle() {
        const title = this._metadata['xesam:title'];
        return typeof title === 'string' ? title : '';
    }

    get trackArtists() {
        const artists = this._metadata['xesam:artist'];
        if (Array.isArray(artists))
            return artists.filter(a => typeof a === 'string');
        return typeof artists === 'string' ? [artists] : [];
    }

    get trackCoverUrl() {
        const url = this._metadata['mpris:artUrl'];
        return typeof url === 'string' ? url : '';
    }

    get length() {
        return Number(this._metadata['mpris:length'] ?? 0);
    }

    get trackId() {
        const id = this._metadata['mpris:trackid'];
        return typeof id === 'string' ? id : null;
    }

    get canGoNext() {
        return Boolean(this._props.CanGoNext);
    }

    get canGoPrevious() {
        return Boolean(this._props.CanGoPrevious);
    }

    get canSeek() {
        return Boolean(this._props.CanSeek);
    }

    get album() {
        const album = this._metadata['xesam:album'];
        return typeof album === 'string' ? album : '';
    }

    // null when the player does not have them
    get volume() {
        return typeof this._props.Volume === 'number' ? this._props.Volume : null;
    }

    get shuffle() {
        return typeof this._props.Shuffle === 'boolean' ? this._props.Shuffle : null;
    }

    get loopStatus() {
        return typeof this._props.LoopStatus === 'string' ? this._props.LoopStatus : null;
    }

    get playing() {
        return this.status === 'Playing';
    }

    get rate() {
        return typeof this._props.Rate === 'number' && this._props.Rate > 0 ? this._props.Rate : 1;
    }

    // Writable properties (Volume, Shuffle, LoopStatus); kept here at once, the player confirms
    set(name, value) {
        this._props[name] = value.recursiveUnpack();
        Gio.DBus.session.call(this.busName, PLAYER_PATH, 'org.freedesktop.DBus.Properties', 'Set',
            new GLib.Variant('(ssv)', [PLAYER_IFACE, name, value]), null,
            Gio.DBusCallFlags.NONE, 2000, null, (connection, result) => {
                try {
                    connection.call_finish(result);
                } catch {}
            });
        this.emit('changed');
    }

    get identity() {
        return typeof this._root.Identity === 'string' ? this._root.Identity : '';
    }

    get app() {
        const entry = this._root.DesktopEntry;
        if (typeof entry !== 'string' || !entry)
            return null;
        const apps = Shell.AppSystem.get_default();
        return apps.lookup_app(`${entry}.desktop`) ?? apps.lookup_desktop_wmclass(entry);
    }

    _call(method, params = null) {
        Gio.DBus.session.call(this.busName, PLAYER_PATH, PLAYER_IFACE, method, params, null,
            Gio.DBusCallFlags.NONE, 2000, null, (connection, result) => {
                try {
                    connection.call_finish(result);
                } catch {}
            });
    }

    playPause() {
        this._call('PlayPause');
    }

    next() {
        this._call('Next');
    }

    previous() {
        this._call('Previous');
    }

    setPosition(position) {
        if (this.trackId)
            this._call('SetPosition', new GLib.Variant('(ox)', [this.trackId, position]));
    }

    // The app's own window when it has one (Raise may be refused by focus stealing prevention)
    raise() {
        const app = this.app;
        if (app) {
            app.activate();
            return;
        }
        Gio.DBus.session.call(this.busName, PLAYER_PATH, ROOT_IFACE, 'Raise', null, null,
            Gio.DBusCallFlags.NONE, 2000, null, null);
    }

    destroy() {
        this._cancellable.cancel();
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = 0;
        Gio.DBus.session.signal_unsubscribe(this._signalId);
    }
});

// Every org.mpris.MediaPlayer2.* name on the bus
class Players {
    constructor(onAdded, onRemoved) {
        this._players = new Map();
        this._onAdded = onAdded;
        this._onRemoved = onRemoved;
        this._cancellable = new Gio.Cancellable();
        this._signalId = Gio.DBus.session.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus',
            'NameOwnerChanged', '/org/freedesktop/DBus', null, Gio.DBusSignalFlags.NONE,
            (connection, sender, path, iface, signal, params) => {
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (!name.startsWith(PREFIX))
                    return;
                if (oldOwner)
                    this._remove(name);
                if (newOwner)
                    this._add(name, newOwner);
            });
        this._list();
    }

    async _list() {
        try {
            const [names] = (await Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
                'org.freedesktop.DBus', 'ListNames', null, new GLib.VariantType('(as)'),
                Gio.DBusCallFlags.NONE, -1, this._cancellable)).deepUnpack();
            for (const name of names.filter(n => n.startsWith(PREFIX))) {
                const [owner] = (await Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
                    'org.freedesktop.DBus', 'GetNameOwner', new GLib.Variant('(s)', [name]),
                    new GLib.VariantType('(s)'), Gio.DBusCallFlags.NONE, -1, this._cancellable)).deepUnpack();
                this._add(name, owner);
            }
        } catch (e) {
            if (!this._cancellable.is_cancelled())
                console.debug(`Material GNOME: media players: ${e.message}`);
        }
    }

    _add(name, owner) {
        if (this._players.has(name))
            return;
        const player = new Player(name, owner);
        this._players.set(name, player);
        this._onAdded(player);
    }

    _remove(name) {
        const player = this._players.get(name);
        if (!player)
            return;
        this._players.delete(name);
        this._onRemoved(player);
        player.destroy();
    }

    destroy() {
        this._cancellable.cancel();
        Gio.DBus.session.signal_unsubscribe(this._signalId);
        for (const player of this._players.values())
            player.destroy();
        this._players.clear();
    }
}

// Covers as local files: St draws a background image with rounded corners (an icon is not clipped)
class Covers {
    constructor() {
        this._session = null;
        this._cancellable = new Gio.Cancellable();
        this._pending = new Map();
    }

    // Local path of a cover URL, or null
    async path(url) {
        if (!url)
            return null;
        if (url.startsWith('file://')) {
            try {
                return GLib.filename_from_uri(url)[0];
            } catch {
                return null;
            }
        }
        if (!/^https?:\/\//.test(url))
            return null;
        const path = GLib.build_filenamev([COVER_DIR,
            GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, url, -1)]);
        if (GLib.file_test(path, GLib.FileTest.EXISTS))
            return path;
        if (!this._pending.has(url))
            this._pending.set(url, this._fetch(url, path).finally(() => this._pending.delete(url)));
        return this._pending.get(url);
    }

    async _fetch(url, path) {
        try {
            this._session ??= new Soup.Session({timeout: 15});
            const message = Soup.Message.new('GET', url);
            if (!message)
                return null;
            const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, this._cancellable);
            if (message.get_status() !== Soup.Status.OK || !bytes.get_size())
                return null;
            GLib.mkdir_with_parents(COVER_DIR, 0o700);
            GLib.file_set_contents(path, bytes.toArray());
            this._prune();
            return path;
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.debug(`Material GNOME: cover ${url}: ${e.message}`);
            return null;
        }
    }

    _prune() {
        const dir = Gio.File.new_for_path(COVER_DIR);
        const files = [];
        const enumerator = dir.enumerate_children('standard::name,time::modified', Gio.FileQueryInfoFlags.NONE, null);
        for (let info; (info = enumerator.next_file(null));)
            files.push([info.get_name(), info.get_attribute_uint64('time::modified')]);
        files.sort((a, b) => b[1] - a[1]);
        for (const [name] of files.slice(COVER_KEEP))
            dir.get_child(name).delete(null);
    }

    destroy() {
        this._cancellable.cancel();
        this._session?.abort();
        this._session = null;
    }
}

// A round or rounded cover: the image when there is one, otherwise the app's icon
const Cover = GObject.registerClass(
class MaterialMediaCover extends St.Bin {
    _init(styleClass, iconSize) {
        super._init({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER});
        this._icon = new St.Icon({icon_size: iconSize, x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER, x_expand: true, y_expand: true});
        this.set_child(this._icon);
    }

    show(path, gicon) {
        if (path) {
            this.style = `background-image: url("${GLib.filename_to_uri(path, null)}");`;
            this._icon.hide();
        } else {
            this.style = null;
            this._icon.gicon = gicon ?? new Gio.ThemedIcon({name: 'audio-x-generic-symbolic'});
            this._icon.show();
        }
    }
});

// ----- Colors from the cover -----
// The card takes the cover's main hue, as Android's media player does: tones of that hue for the
// surface, the text, the accent (progress, play button). Grey covers give grey tones.
function coverHue(path) {
    const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 40, 40, false);
    const pixels = pixbuf.get_pixels();
    const channels = pixbuf.get_n_channels();
    const stride = pixbuf.get_rowstride();
    const bins = Array.from({length: 36}, () => ({weight: 0, x: 0, y: 0, sat: 0}));
    let total = 0;
    for (let row = 0; row < pixbuf.get_height(); row++) {
        for (let col = 0; col < pixbuf.get_width(); col++) {
            const i = row * stride + col * channels;
            const [r, g, b] = [pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255];
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            const chroma = max - min;
            if (chroma < 0.12 || max < 0.15)
                continue;
            let hue = max === r ? ((g - b) / chroma) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
            hue = (hue * 60 + 360) % 360;
            const bin = bins[Math.floor(hue / 10) % 36];
            const weight = chroma * max;
            bin.weight += weight;
            bin.x += Math.cos(hue * Math.PI / 180) * weight;
            bin.y += Math.sin(hue * Math.PI / 180) * weight;
            bin.sat += (chroma / max) * weight;
            total += weight;
        }
    }
    const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
    // Too little color: a grey cover
    if (total < 8 || best.weight < 2)
        return {hue: 0, sat: 0};
    return {hue: (Math.atan2(best.y, best.x) * 180 / Math.PI + 360) % 360, sat: best.sat / best.weight};
}

function hsl(h, s, l) {
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
    return `rgb(${f(0)},${f(8)},${f(4)})`;
}

function palette({hue, sat}, dark) {
    const tint = Math.min(sat, 0.5);
    const accent = sat ? Math.min(Math.max(sat, 0.45), 0.8) : 0;
    return dark ? {
        surface: hsl(hue, tint * 0.7, 0.16),
        high: hsl(hue, tint * 0.6, 0.25),
        accent: hsl(hue, accent, 0.74),
        onAccent: hsl(hue, accent * 0.7, 0.16),
        text: hsl(hue, tint * 0.4, 0.94),
        variant: hsl(hue, tint * 0.35, 0.74),
    } : {
        surface: hsl(hue, tint * 0.8, 0.92),
        high: hsl(hue, tint * 0.6, 0.84),
        accent: hsl(hue, accent, 0.36),
        onAccent: hsl(hue, accent * 0.4, 0.97),
        text: hsl(hue, tint * 0.5, 0.12),
        variant: hsl(hue, tint * 0.4, 0.34),
    };
}

// ----- Lyrics (lrclib.net, only while they are turned on) -----
class Lyrics {
    constructor() {
        this._session = null;
        this._cancellable = new Gio.Cancellable();
        this._cache = new Map();
    }

    // {synced: [{time (µs), text}]} or {plain: [text]} or null
    async find(player) {
        const artist = player.trackArtists[0] ?? '';
        const key = `${artist}\n${player.trackTitle}`;
        if (this._cache.has(key))
            return this._cache.get(key);
        const query = params => Object.entries(params).filter(([, v]) => v)
            .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
        let found = await this._get(`https://lrclib.net/api/get?${query({
            track_name: player.trackTitle,
            artist_name: artist,
            album_name: player.album,
            duration: player.length > 0 ? Math.round(player.length / 1000000) : '',
        })}`);
        if (!found) {
            const results = await this._get(`https://lrclib.net/api/search?${query({
                track_name: player.trackTitle,
                artist_name: artist,
            })}`);
            if (Array.isArray(results))
                found = results.find(r => r.syncedLyrics) ?? results.find(r => r.plainLyrics);
        }
        const lyrics = found?.syncedLyrics ? {synced: parseLrc(found.syncedLyrics)}
            : found?.plainLyrics ? {plain: found.plainLyrics.split('\n')} : null;
        if (this._cancellable.is_cancelled())
            return null;
        this._cache.set(key, lyrics);
        if (this._cache.size > 50)
            this._cache.delete(this._cache.keys().next().value);
        return lyrics;
    }

    async _get(url) {
        try {
            this._session ??= new Soup.Session({timeout: 15, user_agent: 'Material GNOME (https://github.com/Radinux/material-gnome)'});
            const message = Soup.Message.new('GET', url);
            const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, this._cancellable);
            if (message.get_status() !== Soup.Status.OK)
                return null;
            return JSON.parse(new TextDecoder().decode(bytes.toArray()));
        } catch {
            return null;
        }
    }

    destroy() {
        this._cancellable.cancel();
        this._session?.abort();
        this._session = null;
    }
}

function parseLrc(text) {
    const lines = [];
    for (const line of text.split('\n')) {
        const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
        const words = line.replace(/\[[^\]]*\]/g, '').trim();
        for (const [, m, s] of stamps)
            lines.push({time: Math.round((Number(m) * 60 + Number(s)) * 1000000), text: words || '♪'});
    }
    return lines.sort((a, b) => a.time - b.time);
}

function controlButton(iconName, styleClass, callback) {
    const button = new St.Button({
        style_class: styleClass,
        can_focus: true,
        child: new St.Icon({icon_name: iconName}),
    });
    button.connect('clicked', () => callback());
    return button;
}

function iconButton(file, styleClass, callback) {
    const button = controlButton('', styleClass, callback);
    button.child.gicon = Gio.FileIcon.new(Gio.File.new_for_path(GLib.build_filenamev([ICONS, file])));
    return button;
}

const MediaIndicator = GObject.registerClass(
class MaterialMediaIndicator extends PanelMenu.Button {
    _init(settings) {
        super._init(0.5, _('Media'));
        this.add_style_class_name('material-media');
        this._settings = settings;
        this._covers = new Covers();
        this._lyrics = new Lyrics();
        this._order = []; // players, the last one that started playing first
        this._player = null;
        this._coverUrl = null;
        this._tickId = 0;
        this._lyricsId = 0;
        this._position = {value: 0, at: 0, playing: false};
        this._palette = null;
        this._lines = [];
        this._lyricsKey = null;
        this._current = -1;

        // Chip
        const chip = new St.BoxLayout({style_class: 'material-media-chip', y_align: Clutter.ActorAlign.CENTER});
        this._chipCover = new Cover('material-media-chip-cover', 14);
        this._chipTitle = new St.Label({style_class: 'material-media-chip-title', y_align: Clutter.ActorAlign.CENTER});
        this._chipArtist = new St.Label({style_class: 'material-media-chip-artist', y_align: Clutter.ActorAlign.CENTER});
        for (const label of [this._chipTitle, this._chipArtist])
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const text = new St.BoxLayout({style_class: 'material-media-chip-text', y_align: Clutter.ActorAlign.CENTER});
        text.add_child(this._chipTitle);
        text.add_child(this._chipArtist);
        this._chipPrev = controlButton('media-skip-backward-symbolic', 'material-media-chip-button',
            () => this._player?.previous());
        this._chipPlay = controlButton('media-playback-start-symbolic', 'material-media-chip-button',
            () => this._player?.playPause());
        this._chipNext = controlButton('media-skip-forward-symbolic', 'material-media-chip-button',
            () => this._player?.next());
        const buttons = new St.BoxLayout({style_class: 'material-media-chip-buttons', y_align: Clutter.ActorAlign.CENTER});
        for (const button of [this._chipPrev, this._chipPlay, this._chipNext])
            buttons.add_child(button);
        chip.add_child(this._chipCover);
        chip.add_child(text);
        chip.add_child(buttons);
        this.add_child(chip);
        // The menu opens on press: not on the chip's buttons, which have their own click
        this._clickGesture.connect('may-recognize',
            () => ![this._chipPrev, this._chipPlay, this._chipNext].some(button => button.hover));

        // Menu: a card
        this.menu.box.add_style_class_name('material-media-menu');
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        item.add_style_class_name('material-media-item');
        const card = new St.BoxLayout({style_class: 'material-media-card', orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        item.add_child(card);
        this.menu.addMenuItem(item);

        // Cover, title, artist, album (a click raises the app); lyrics on/off
        const headRow = new St.BoxLayout({style_class: 'material-media-head-row', x_expand: true});
        const head = new St.Button({style_class: 'material-media-head', can_focus: true, x_expand: true});
        const headBox = new St.BoxLayout({x_expand: true});
        head.set_child(headBox);
        head.connect('clicked', () => this._raise());
        this._art = new Cover('material-media-art', 40);
        const info = new St.BoxLayout({style_class: 'material-media-info', orientation: Clutter.Orientation.VERTICAL,
            y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this._title = new St.Label({style_class: 'material-media-title'});
        this._artist = new St.Label({style_class: 'material-media-artist'});
        this._album = new St.Label({style_class: 'material-media-album'});
        for (const label of [this._title, this._artist, this._album]) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            info.add_child(label);
        }
        headBox.add_child(this._art);
        headBox.add_child(info);
        this._lyricsButton = iconButton('material-media-lyrics-symbolic.svg', 'material-media-toggle', () =>
            settings.set_boolean('panel-media-lyrics', !settings.get_boolean('panel-media-lyrics')));
        this._lyricsButton.y_align = Clutter.ActorAlign.START;
        this._lyricsButton.accessible_name = _('Lyrics');
        headRow.add_child(head);
        headRow.add_child(this._lyricsButton);
        card.add_child(headRow);

        // Lyrics: the current line in the middle, a click on a line goes there
        this._lyricsView = new St.ScrollView({
            style_class: 'material-media-lyrics',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.EXTERNAL,
            x_expand: true,
        });
        this._lyricsBox = new St.BoxLayout({style_class: 'material-media-lyrics-box', orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        this._lyricsView.set_child(this._lyricsBox);
        card.add_child(this._lyricsView);

        // Progress: elapsed, remaining
        this._progress = new St.BoxLayout({style_class: 'material-media-progress', orientation: Clutter.Orientation.VERTICAL});
        this._slider = new Slider(0);
        this._slider.add_style_class_name('material-media-slider');
        this._slider.connect('drag-begin', () => (this._seeking = true));
        this._slider.connect('drag-end', () => {
            this._seeking = false;
            this._seek(this._slider.value * (this._player?.length ?? 0));
        });
        const times = new St.BoxLayout({style_class: 'material-media-times'});
        this._elapsed = new St.Label({style_class: 'material-media-time', x_expand: true});
        this._length = new St.Label({style_class: 'material-media-time'});
        times.add_child(this._elapsed);
        times.add_child(this._length);
        this._progress.add_child(this._slider);
        this._progress.add_child(times);
        card.add_child(this._progress);

        // Shuffle · previous, play/pause, next · repeat
        const controls = new St.BoxLayout({style_class: 'material-media-controls', x_expand: true});
        this._shuffle = controlButton('media-playlist-shuffle-symbolic', 'material-media-toggle', () =>
            this._player?.set('Shuffle', new GLib.Variant('b', !this._player.shuffle)));
        this._shuffle.accessible_name = _('Shuffle');
        this._prev = controlButton('media-skip-backward-symbolic', 'material-media-control', () => this._player?.previous());
        this._play = controlButton('media-playback-start-symbolic', 'material-media-control material-media-play',
            () => this._player?.playPause());
        this._next = controlButton('media-skip-forward-symbolic', 'material-media-control', () => this._player?.next());
        this._repeat = controlButton('media-playlist-repeat-symbolic', 'material-media-toggle', () => {
            const next = {None: 'Playlist', Playlist: 'Track', Track: 'None'}[this._player?.loopStatus] ?? 'None';
            this._player?.set('LoopStatus', new GLib.Variant('s', next));
        });
        this._repeat.accessible_name = _('Repeat');
        const middle = new St.BoxLayout({style_class: 'material-media-controls-middle', x_expand: true, x_align: Clutter.ActorAlign.CENTER});
        for (const button of [this._prev, this._play, this._next])
            middle.add_child(button);
        for (const actor of [this._shuffle, middle, this._repeat]) {
            actor.y_align = Clutter.ActorAlign.CENTER;
            controls.add_child(actor);
        }
        card.add_child(controls);

        // The app (a click raises it) and its volume
        this._footer = new St.BoxLayout({style_class: 'material-media-footer', x_expand: true});
        this._appButton = new St.Button({style_class: 'material-media-app', can_focus: true});
        const appBox = new St.BoxLayout({style_class: 'material-media-app-box'});
        this._appIcon = new St.Icon({style_class: 'material-media-app-icon', icon_size: 16});
        this._appName = new St.Label({style_class: 'material-media-app-name', y_align: Clutter.ActorAlign.CENTER});
        appBox.add_child(this._appIcon);
        appBox.add_child(this._appName);
        this._appButton.set_child(appBox);
        this._appButton.connect('clicked', () => this._raise());
        this._volumeBox = new St.BoxLayout({style_class: 'material-media-volume', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._volumeIcon = new St.Icon({style_class: 'material-media-volume-icon', icon_name: 'audio-volume-high-symbolic'});
        this._volume = new Slider(0);
        this._volume.add_style_class_name('material-media-slider');
        this._volume.x_expand = true;
        this._volume.connect('drag-begin', () => (this._volumeDrag = true));
        this._volume.connect('drag-end', () => (this._volumeDrag = false));
        this._volume.connect('notify::value', () => {
            if (this._volumeSync)
                return;
            this._player?.set('Volume', new GLib.Variant('d', this._volume.value));
        });
        this._volumeBox.add_child(this._volumeIcon);
        this._volumeBox.add_child(this._volume);
        this._footer.add_child(this._appButton);
        this._footer.add_child(this._volumeBox);
        card.add_child(this._footer);

        // The other players
        this._players = new St.BoxLayout({style_class: 'material-media-players', x_align: Clutter.ActorAlign.CENTER});
        card.add_child(this._players);

        this.menu.connect('open-state-changed', (menu, open) => this._tick(open));
        settings.connectObject('changed::panel-media-lyrics', () => this._syncLyrics(), this);
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._interface.connectObject('changed::color-scheme', () => this._applyPalette(), this);

        this._source = new Players(player => this._added(player), player => this._removed(player));
        this._sync();
    }

    get player() {
        return this._player;
    }

    _raise() {
        this._player?.raise();
        this.menu.close();
    }

    _added(player) {
        if (!this._order.includes(player))
            this._order.push(player);
        player.connectObject('changed', () => {
            // The last one that started playing comes first
            if (player.status === 'Playing' && this._order[0] !== player && this._order[0]?.status !== 'Playing')
                this._order = [player, ...this._order.filter(p => p !== player)];
            this._sync();
        }, this);
        this._sync();
    }

    _removed(player) {
        player.disconnectObject(this);
        this._order = this._order.filter(p => p !== player);
        this._sync();
    }

    _pick(player) {
        this._order = [player, ...this._order.filter(p => p !== player)];
        this._sync();
    }

    // Shown: playing or paused, with a title
    _active(player) {
        try {
            return (player.status === 'Playing' || player.status === 'Paused') && Boolean(player.trackTitle);
        } catch {
            return false; // its bus name just went away
        }
    }

    _sync() {
        const players = this._order.filter(p => this._active(p));
        const player = players[0] ?? null;
        if (player !== this._player)
            this._position = {value: 0, at: 0, playing: false};
        this._player = player;
        if (!player) {
            reveal(this, false);
            this.menu.close();
            return;
        }
        const playIcon = player.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._chipPlay.child.icon_name = playIcon;
        this._play.child.icon_name = playIcon;
        const artists = player.trackArtists.join(', ');
        this._chipTitle.text = player.trackTitle;
        this._chipArtist.text = artists ? `· ${artists}` : '';
        this._chipArtist.visible = Boolean(artists);
        this._title.text = player.trackTitle;
        this._artist.text = artists;
        this._artist.visible = Boolean(artists);
        this._album.text = player.album;
        this._album.visible = Boolean(player.album);
        this._appIcon.gicon = player.app?.get_icon() ?? new Gio.ThemedIcon({name: 'audio-x-generic-symbolic'});
        this._appName.text = player.app?.get_name() ?? player.identity;
        this._prev.reactive = this._chipPrev.reactive = player.canGoPrevious;
        this._next.reactive = this._chipNext.reactive = player.canGoNext;

        // Shuffle and repeat only for players that have them (their place is kept: the middle
        // buttons stay centered)
        const shuffle = player.shuffle, loop = player.loopStatus;
        this._shuffle.opacity = shuffle === null ? 0 : 255;
        this._shuffle.reactive = shuffle !== null;
        this._shuffle.checked = Boolean(shuffle);
        this._repeat.opacity = loop === null ? 0 : 255;
        this._repeat.reactive = loop !== null;
        this._repeat.checked = loop === 'Playlist' || loop === 'Track';
        this._repeat.child.icon_name = loop === 'Track' ? 'media-playlist-repeat-song-symbolic' : 'media-playlist-repeat-symbolic';

        const volume = player.volume;
        this._volumeBox.visible = volume !== null;
        if (volume !== null && !this._volumeDrag) {
            this._volumeSync = true;
            this._volume.value = Math.min(Math.max(volume, 0), 1);
            this._volumeSync = false;
            this._volumeIcon.icon_name = volume <= 0 ? 'audio-volume-muted-symbolic'
                : volume < 0.34 ? 'audio-volume-low-symbolic'
                    : volume < 0.67 ? 'audio-volume-medium-symbolic' : 'audio-volume-high-symbolic';
        }

        // Position: kept running between the times it is asked
        const now = GLib.get_monotonic_time();
        this._position = {value: this._estimate(now), at: now, playing: player.playing};

        this._syncCover(player);
        this._syncPlayers(players);
        this._syncProgress();
        this._syncLyrics();
        // Once filled: it opens at its width
        reveal(this, true);
    }

    async _syncCover(player) {
        const url = player.trackCoverUrl;
        if (url === this._coverUrl && this._coverPlayer === player)
            return;
        this._coverUrl = url;
        this._coverPlayer = player;
        const gicon = player.app?.get_icon();
        // The app's icon until the image is there
        this._chipCover.show(null, gicon);
        this._art.show(null, gicon);
        this._hue = null;
        this._applyPalette();
        const path = await this._covers.path(url);
        if (this._coverUrl !== url || this._player !== player || !path)
            return;
        this._chipCover.show(path);
        this._art.show(path);
        try {
            this._hue = coverHue(path);
        } catch {
            this._hue = null;
        }
        this._applyPalette();
    }

    // The card in the cover's colors (the theme's own without a cover)
    _applyPalette() {
        const dark = this._interface.get_string('color-scheme') === 'prefer-dark';
        const p = this._hue ? palette(this._hue, dark) : null;
        this._palette = p;
        const set = (actor, style) => (actor.style = p ? style : null);
        set(this.menu.box, `background-color: ${p?.surface}; color: ${p?.text};`);
        set(this._title, `color: ${p?.text};`);
        for (const label of [this._artist, this._album, this._elapsed, this._length, this._appName])
            set(label, `color: ${p?.variant};`);
        for (const button of [this._prev, this._next, this._shuffle, this._repeat, this._lyricsButton, this._appButton])
            set(button, `color: ${p?.text};`);
        set(this._play, `background-color: ${p?.accent}; color: ${p?.onAccent};`);
        const slider = `-barlevel-active-background-color: ${p?.accent}; -barlevel-background-color: ${p?.high}; color: ${p?.accent};`;
        set(this._slider, slider);
        set(this._volume, slider);
        set(this._volumeIcon, `color: ${p?.variant};`);
        this._syncToggles();
        this._styleLines();
    }

    // Toggles on: the accent (checked style from the theme without a cover)
    _syncToggles() {
        const p = this._palette;
        for (const button of [this._shuffle, this._repeat, this._lyricsButton]) {
            if (!p)
                button.style = null;
            else
                button.style = button.checked ? `background-color: ${p.high}; color: ${p.accent};` : `color: ${p.text};`;
        }
    }

    _syncPlayers(players) {
        this._players.destroy_all_children();
        this._players.visible = players.length > 1;
        if (players.length < 2)
            return;
        for (const player of players) {
            const button = new St.Button({
                style_class: 'material-media-player',
                can_focus: true,
                checked: player === this._player,
                child: new St.Icon({
                    gicon: player.app?.get_icon() ?? new Gio.ThemedIcon({name: 'audio-x-generic-symbolic'}),
                    icon_size: 18,
                }),
            });
            button.accessible_name = player.app?.get_name() ?? player.identity;
            button.connect('clicked', () => this._pick(player));
            this._players.add_child(button);
        }
    }

    // ----- Progress -----
    _estimate(now = GLib.get_monotonic_time()) {
        const {value, at, playing} = this._position;
        return value + (playing && at ? (now - at) * (this._player?.rate ?? 1) : 0);
    }

    _tick(open) {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
        if (this._lyricsId)
            GLib.source_remove(this._lyricsId);
        this._lyricsId = 0;
        if (!open)
            return;
        this._syncLyrics();
        this._syncProgress();
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK, () => {
            this._syncProgress();
            return GLib.SOURCE_CONTINUE;
        });
        this._lyricsId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LYRICS_TICK, () => {
            this._showTime();
            this._followLyrics();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Position is not announced by the players: asked while the menu is open
    _syncProgress() {
        const player = this._player;
        const length = player?.length ?? 0;
        this._progress.visible = length > 0;
        if (!player || !this.menu.isOpen)
            return;
        this._slider.reactive = player.canSeek;
        Gio.DBus.session.call(player.busName, PLAYER_PATH, 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [PLAYER_IFACE, 'Position']), new GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE, 1000, null, (connection, result) => {
                try {
                    const position = Number(unpack(connection.call_finish(result).deepUnpack()[0]));
                    if (this._player !== player || this._seeking)
                        return;
                    this._position = {value: position, at: GLib.get_monotonic_time(), playing: player.playing};
                    this._showTime();
                    this._followLyrics();
                } catch {}
            });
    }

    _showTime() {
        const length = this._player?.length ?? 0;
        if (!(length > 0) || this._seeking)
            return;
        const position = Math.min(this._estimate(), length);
        this._elapsed.text = time(position);
        this._length.text = `-${time(length - position)}`;
        this._slider.value = Math.min(Math.max(position / length, 0), 1);
    }

    _seek(position) {
        const player = this._player;
        const length = player?.length ?? 0;
        if (!player || !(length > 0) || !player.trackId || !player.canSeek)
            return;
        position = Math.round(Math.min(Math.max(position, 0), length));
        this._position = {value: position, at: GLib.get_monotonic_time(), playing: player.playing};
        this._showTime();
        player.setPosition(position);
        this._followLyrics();
    }

    // ----- Lyrics -----
    async _syncLyrics() {
        const on = this._settings.get_boolean('panel-media-lyrics');
        this._lyricsButton.checked = on;
        this._syncToggles();
        const player = this._player;
        this._lyricsView.visible = on && Boolean(player);
        if (!on || !player || !this.menu.isOpen)
            return;
        const key = `${player.trackArtists.join(', ')}\n${player.trackTitle}`;
        if (key === this._lyricsKey)
            return;
        this._lyricsKey = key;
        this._showLines(null, _('Looking for lyrics…'));
        const lyrics = await this._lyrics.find(player);
        if (this._lyricsKey !== key)
            return;
        this._showLines(lyrics, _('No lyrics for this song'));
    }

    _showLines(lyrics, empty) {
        this._lyricsBox.destroy_all_children();
        this._lines = [];
        this._current = -1;
        this._synced = Boolean(lyrics?.synced);
        const lines = lyrics?.synced ?? lyrics?.plain?.map(text => ({time: -1, text})) ?? [];
        if (!lines.length) {
            this._lyricsBox.add_child(new St.Label({style_class: 'material-media-lyrics-empty', text: empty,
                x_align: Clutter.ActorAlign.CENTER}));
            this._styleLines();
            return;
        }
        for (const line of lines) {
            const label = new St.Label({text: line.text, x_align: Clutter.ActorAlign.CENTER});
            label.clutter_text.line_wrap = true;
            label.clutter_text.line_alignment = Pango.Alignment.CENTER;
            label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            const button = new St.Button({style_class: 'material-media-lyric', child: label, x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
                can_focus: false, reactive: this._synced});
            if (this._synced)
                button.connect('clicked', () => this._seek(line.time));
            this._lyricsBox.add_child(button);
            this._lines.push({time: line.time, button});
        }
        this._lyricsView.vadjustment.value = 0;
        this._styleLines();
        this._followLyrics();
    }

    // The line being sung in the middle, the others dimmed
    _followLyrics() {
        if (!this._synced || !this._lines.length || !this._lyricsView.visible)
            return;
        const position = this._estimate() + LYRICS_AHEAD;
        let index = -1;
        for (let i = 0; i < this._lines.length && this._lines[i].time <= position; i++)
            index = i;
        if (index === this._current)
            return;
        this._current = index;
        this._styleLines();
        const line = this._lines[Math.max(index, 0)].button;
        const adjustment = this._lyricsView.vadjustment;
        const target = line.y + line.height / 2 - adjustment.page_size / 2;
        adjustment.ease(Math.max(0, Math.min(target, adjustment.upper - adjustment.page_size)), {
            duration: 350,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _styleLines() {
        const p = this._palette;
        for (const [i, {button}] of this._lines.entries()) {
            const current = this._synced && i === this._current;
            if (current)
                button.add_style_pseudo_class('checked');
            else
                button.remove_style_pseudo_class('checked');
            button.style = p ? `color: ${current || !this._synced ? p.text : p.variant};` : null;
        }
        for (const child of this._lyricsBox.get_children()) {
            if (child instanceof St.Label)
                child.style = p ? `color: ${p.variant};` : null;
        }
    }

    destroy() {
        this._tick(false);
        for (const player of this._order)
            player.disconnectObject(this);
        this._order = [];
        this._source.destroy();
        this._source = null;
        this._covers.destroy();
        this._lyrics.destroy();
        this._settings.disconnectObject(this);
        this._interface.disconnectObject(this);
        super.destroy();
    }
});

// The chip lives in the center island, after the clock, while its setting is on
export class MaterialMedia {
    constructor(settings) {
        this._settings = settings;
        this._indicator = null;
        settings.connectObject('changed::panel-media', () => this._sync(), this);
        this._sync();
    }

    get indicator() {
        return this._indicator;
    }

    _sync() {
        const on = this._settings.get_boolean('panel-media');
        if (on && !this._indicator) {
            this._indicator = new MediaIndicator(this._settings);
            const center = Main.panel._centerBox;
            const clock = Main.panel.statusArea.dateMenu?.container;
            const index = clock?.get_parent() === center ? center.get_children().indexOf(clock) + 1 : -1;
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
