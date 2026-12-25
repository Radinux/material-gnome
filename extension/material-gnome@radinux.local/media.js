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
import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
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
const CHIP_TICK = 1000;        // ms, the chip's progress moves on while something plays
const CHIP_ASK = 5;            // the position is asked again every that many chip ticks
const LYRICS_TICK = 200;      // ms, progress and lyrics follow the estimated position in between
const LYRICS_AHEAD = 200000;  // µs, a line is highlighted that much before it is sung
const WAVE_LENGTH = 40;    // px, the played part of the progress waves (as on Android) while playing: long, soft waves
const WAVE_AMPLITUDE = 3;  // px
const WAVE_SPEED = 24;     // px a second, toward the handle
const WAVE_FADE = 300;     // ms, the waves grow when playing starts and flatten when it stops
const THUMB_WIDTH = 4;     // px, the handle: a rounded vertical bar…
const THUMB_GAP = 4;       // px, with a gap on each side (Material 3 expressive)
const MARQUEE_SPEED = 40;  // px a second, text too long for its place scrolls…
const MARQUEE_PAUSE = 2500; // ms, … after this long at its start
const MARQUEE_GAP = 48;    // px, at least, between the end of the text and its start coming back
                           // (as wide as the place: the end is gone before the start comes back)
const MARQUEE_FADE = 16;   // px, the text fades out at the edges it is cut at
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

    // The track's page (a YouTube watch address gives its video, for YouTube Music's lyrics)
    get trackUrl() {
        const url = this._metadata['xesam:url'];
        return typeof url === 'string' ? url : '';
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

function hsl(h, s, l, alpha = 1) {
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
    return alpha < 1 ? `rgba(${f(0)},${f(8)},${f(4)},${alpha})` : `rgb(${f(0)},${f(8)},${f(4)})`;
}

// Blur my Shell blurs the popups (its style class on Main.uiGroup): the card's surface lets its
// blur through, as the theme's menus (60 % opaque)
const BLURRED_SURFACE = 0.6;

function popupsBlurred() {
    return /\bbms-popup-(background|surface)-/.test(Main.uiGroup.get_style_class_name() ?? '');
}

function palette({hue, sat}, dark, blurred) {
    const tint = Math.min(sat, 0.5);
    const accent = sat ? Math.min(Math.max(sat, 0.45), 0.8) : 0;
    const surface = blurred ? BLURRED_SURFACE : 1;
    return dark ? {
        surface: hsl(hue, tint * 0.7, 0.16, surface),
        chip: hsl(hue, tint * 0.7, 0.2),
        fill: hsl(hue, tint * 0.8, 0.3),
        high: hsl(hue, tint * 0.6, 0.25),
        accent: hsl(hue, accent, 0.74),
        onAccent: hsl(hue, accent * 0.7, 0.16),
        text: hsl(hue, tint * 0.4, 0.94),
        hover: hsl(hue, tint * 0.4, 0.94, 0.18),
        accentHover: hsl(hue, accent, 0.86),
        variant: hsl(hue, tint * 0.35, 0.74),
    } : {
        surface: hsl(hue, tint * 0.8, 0.92, surface),
        chip: hsl(hue, tint * 0.8, 0.88),
        fill: hsl(hue, tint * 0.8, 0.78),
        high: hsl(hue, tint * 0.6, 0.84),
        accent: hsl(hue, accent, 0.36),
        onAccent: hsl(hue, accent * 0.4, 0.97),
        text: hsl(hue, tint * 0.5, 0.12),
        hover: hsl(hue, tint * 0.5, 0.12, 0.12),
        accentHover: hsl(hue, accent, 0.46),
        variant: hsl(hue, tint * 0.4, 0.34),
    };
}

// ----- Lyrics (only while they are turned on), found as MikeTune finds them -----
// YouTube Music's own for the song first (synced line by line most of the time, given only to its
// Android app): its video from the player's address, else the first song of a YouTube Music search
// whose title matches. Else LRCLIB (https://lrclib.net, free, no key), searched by artist and
// title, the result closest in length. YouTube Music's plain text is better than a namesake's,
// not better than synced lines.
const YTM = 'https://music.youtube.com/youtubei/v1/';
const YTM_WEB_VERSION = '1.20241127.01.00';
const YTM_ANDROID_VERSION = '7.27.52';
const YTM_WEB_AGENT = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
const YTM_SONGS = 'EgWKAQIIAWoMEA4QChADEAQQCRAF'; // search filter: songs
const LYRICS_AGENT = 'Material GNOME (https://github.com/Radinux/material-gnome)';
const LENGTH_GAP = 8; // s, at most between the song and LRCLIB's result, when both are known

// Words in brackets that are not part of the title: "(Official Video)", "[HD]", "(Lyrics)"…
const TITLE_NOISE = new Set(['official', 'officiel', 'video', 'vidéo', 'clip', 'audio', 'lyric', 'lyrics',
    'paroles', 'visualizer', 'visualiser', 'hd', '4k', 'hq', 'remaster', 'remastered', 'mv']);

function cleanTitle(title) {
    return title.replace(/[([][^)\]]*[)\]]/g, part =>
        part.slice(1, -1).toLowerCase().split(/[^\p{L}\p{N}]+/u).some(w => TITLE_NOISE.has(w)) ? ' ' : part)
        .replace(/\|/g, ' ').split(/\s+/).filter(Boolean).join(' ');
}

// Without "feat. …" / "(with …)" (LRCLIB does not always put the guests in the title)
function stripFeat(title) {
    const lower = title.toLowerCase();
    const cuts = [' (feat', ' [feat', ' feat.', ' ft.', ' (ft', ' (with ', ' (avec ', ' featuring ']
        .map(m => lower.indexOf(m)).filter(at => at >= 0);
    return cuts.length ? title.slice(0, Math.min(...cuts)).trim() : title;
}

const normalized = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The first value of `key` anywhere in `node` that `accept` takes
function findKey(node, key, accept = () => true) {
    if (Array.isArray(node)) {
        for (const child of node) {
            const found = findKey(child, key, accept);
            if (found !== undefined)
                return found;
        }
    } else if (node && typeof node === 'object') {
        if (key in node && accept(node[key]))
            return node[key];
        for (const child of Object.values(node)) {
            const found = findKey(child, key, accept);
            if (found !== undefined)
                return found;
        }
    }
    return undefined;
}

const runsText = node => node?.simpleText ?? node?.runs?.map(r => r.text ?? '').join('') ?? '';

// The video of a YouTube (Music) watch address
function videoOf(url) {
    const match = /(?:[?&]v=|youtu\.be\/)([\w-]{11})/.exec(url);
    return match?.[1] ?? null;
}

class Lyrics {
    constructor() {
        this._session = null;
        this._cancellable = new Gio.Cancellable();
        this._cache = new Map();
        const code = (GLib.getenv('LC_ALL') || GLib.getenv('LANG') || '').split('.')[0].split('_');
        this._hl = code[0]?.length === 2 ? code[0] : 'en';
        this._gl = code[1]?.length === 2 ? code[1] : 'US';
    }

    // {synced: [{time (µs), text}]} or {plain: [text]} or null
    async find(player) {
        const artist = (player.trackArtists[0] ?? '').split(', ')[0];
        const title = cleanTitle(player.trackTitle);
        const key = `${artist}\n${player.trackTitle}`;
        if (this._cache.has(key))
            return this._cache.get(key);
        const length = player.length > 0 ? player.length / 1000000 : 0;

        const youtube = await this._youtube(videoOf(player.trackUrl), artist, title).catch(() => null);
        let lyrics = youtube?.synced ? youtube : null;
        if (!lyrics) {
            let found = await this._lrclib({track_name: title, artist_name: artist}, length);
            const bare = stripFeat(title);
            if (!found && bare !== title)
                found = await this._lrclib({track_name: bare, artist_name: artist}, length);
            if (!found)
                found = await this._lrclib({q: `${artist} ${title}`.trim()}, length);
            lyrics = found?.plain && youtube ? youtube : found ?? youtube;
        }
        if (this._cancellable.is_cancelled())
            return null;
        this._cache.set(key, lyrics);
        if (this._cache.size > 50)
            this._cache.delete(this._cache.keys().next().value);
        return lyrics;
    }

    // LRCLIB: the result closest in length (within LENGTH_GAP when known), synced first
    async _lrclib(params, length) {
        const query = Object.entries(params).filter(([, v]) => v)
            .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
        const results = await this._get(`https://lrclib.net/api/search?${query}`);
        if (!Array.isArray(results))
            return null;
        const gap = r => length > 0 && r.duration > 0 ? Math.abs(r.duration - length) : 0;
        const candidates = results.filter(r => gap(r) <= LENGTH_GAP).sort((a, b) => gap(a) - gap(b));
        const has = (r, k) => typeof r[k] === 'string' && r[k].trim() !== '';
        const pick = candidates.find(r => has(r, 'syncedLyrics')) ?? candidates.find(r => has(r, 'plainLyrics'));
        if (!pick)
            return null;
        return has(pick, 'syncedLyrics') ? {synced: parseLrc(pick.syncedLyrics)}
            : {plain: pick.plainLyrics.split('\n')};
    }

    // YouTube Music's lyrics of the video, or of the first song found whose title matches
    async _youtube(video, artist, title) {
        if (!video && title) {
            const found = await this._innertube('search', {query: `${artist} ${title}`.trim(), params: YTM_SONGS});
            const song = findKey(found, 'musicResponsiveListItemRenderer');
            const name = runsText(findKey(song, 'text'));
            const wanted = normalized(stripFeat(title)), got = normalized(stripFeat(name));
            if (song && wanted && got && (got.includes(wanted) || wanted.includes(got)))
                video = findKey(song, 'videoId', v => typeof v === 'string');
        }
        if (!video)
            return null;
        const next = await this._innertube('next', {videoId: video});
        const browseId = findKey(next, 'browseId', v => typeof v === 'string' && v.startsWith('MPLYt'));
        if (!browseId)
            return null;
        const android = await this._innertube('browse', {browseId}, true);
        const timed = findKey(android, 'timedLyricsData', Array.isArray);
        if (timed?.length) {
            const synced = timed.map(o => ({
                time: Number(o.cueRange?.startTimeMilliseconds) * 1000,
                text: (o.lyricLine ?? '').trim() || '♪',
            })).filter(l => Number.isFinite(l.time)).sort((a, b) => a.time - b.time);
            if (synced.length)
                return {synced};
        }
        const web = await this._innertube('browse', {browseId});
        const shelf = findKey(web, 'musicDescriptionShelfRenderer');
        const plain = runsText(shelf?.description).trim();
        return plain ? {plain: plain.split('\n')} : null;
    }

    _innertube(endpoint, body, android = false) {
        const client = android
            ? {clientName: 'ANDROID_MUSIC', clientVersion: YTM_ANDROID_VERSION, androidSdkVersion: 34, hl: this._hl, gl: this._gl}
            : {clientName: 'WEB_REMIX', clientVersion: YTM_WEB_VERSION, hl: this._hl, gl: this._gl};
        const headers = android ? {
            'User-Agent': `com.google.android.apps.youtube.music/${YTM_ANDROID_VERSION} (Linux; U; Android 14) gzip`,
            'X-YouTube-Client-Name': '21',
            'X-YouTube-Client-Version': YTM_ANDROID_VERSION,
        } : {
            'Origin': 'https://music.youtube.com',
            'Referer': 'https://music.youtube.com/',
            'User-Agent': YTM_WEB_AGENT,
            'X-YouTube-Client-Name': '67',
            'X-YouTube-Client-Version': YTM_WEB_VERSION,
        };
        return this._get(`${YTM}${endpoint}?prettyPrint=false`, {...body, context: {client}}, headers);
    }

    // JSON from a GET, or from a POST of `body`; null when it fails
    async _get(url, body = null, headers = {}) {
        try {
            this._session ??= new Soup.Session({timeout: 15, user_agent: LYRICS_AGENT});
            const message = Soup.Message.new(body ? 'POST' : 'GET', url);
            for (const [name, value] of Object.entries(headers))
                message.request_headers.replace(name, value);
            if (body) {
                message.set_request_body_from_bytes('application/json',
                    new GLib.Bytes(new TextEncoder().encode(JSON.stringify(body))));
            }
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

// ----- Text that scrolls (in a loop, as Android's marquee) when it is too long for its place -----
const Marquee = GObject.registerClass(
class MaterialMarquee extends St.Widget {
    _init(styleClass) {
        super._init({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER});
        // In a scroll view for its fading edges (only where the text is cut)
        this._view = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER,
            style: `-st-hfade-offset: ${MARQUEE_FADE}px;`,
        });
        this._track = new St.BoxLayout({style: `spacing: ${MARQUEE_GAP}px;`});
        this._first = new St.Label();
        this._second = new St.Label({visible: false}); // the start coming back
        // Whole (not ellipsized): the view scrolls over all of it
        for (const label of [this._first, this._second]) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            this._track.add_child(label);
        }
        this._view.set_child(this._track);
        this.add_child(this._view);
        this._overflow = false;
        this._gap = MARQUEE_GAP;
        this._place = 0;
        this._laterId = 0;
        this.connect('notify::mapped', () => this._queueSync());
        this.connect('destroy', () => {
            if (this._laterId)
                global.compositor.get_laters().remove(this._laterId);
            this._laterId = 0;
        });
    }

    get text() {
        return this._text ?? '';
    }

    set text(text) {
        this.setText(text);
    }

    // markup: Pango markup shown for that text (the text is what is read)
    setText(text, markup = null) {
        text ??= '';
        if (text === this._text && markup === this._markup)
            return;
        this._text = text;
        this._markup = markup;
        for (const label of [this._first, this._second]) {
            if (markup)
                label.clutter_text.set_markup(markup);
            else
                label.text = text;
        }
        this._restart = true;
        this.queue_relayout();
        this._queueSync();
    }

    vfunc_get_preferred_width(forHeight) {
        const node = this.get_theme_node();
        const [, natural] = this._first.get_preferred_width(node.adjust_for_height(forHeight));
        return node.adjust_preferred_width(0, natural);
    }

    vfunc_get_preferred_height(forWidth) {
        const node = this.get_theme_node();
        const [min, natural] = this._first.get_preferred_height(-1);
        return node.adjust_preferred_height(min, natural);
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const content = this.get_theme_node().get_content_box(box);
        const [, height] = this._track.get_preferred_height(-1);
        const child = new Clutter.ActorBox();
        child.set_origin(content.x1, content.y1 + Math.floor((content.get_height() - height) / 2));
        child.set_size(content.get_width(), height);
        this._view.allocate(child);
        this._place = content.get_width();
        const overflow = this._first.get_preferred_width(-1)[1] > content.get_width() + 0.5;
        if (overflow !== this._overflow) {
            this._overflow = overflow;
            this._restart = true;
            this._queueSync();
        }
    }

    _queueSync() {
        if (this._laterId)
            return;
        this._laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laterId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    // From its start: a pause, then the text goes by until its copy is where it started, and again
    _sync() {
        const moving = this._overflow && this.mapped && St.Settings.get().enable_animations;
        this._second.visible = this._overflow;
        const adjustment = this._view.hadjustment;
        if (moving && adjustment.get_transition('value') && !this._restart)
            return;
        this._restart = false;
        adjustment.remove_transition('value');
        adjustment.value = 0;
        if (!moving)
            return;
        const gap = Math.max(MARQUEE_GAP, Math.ceil(this._place));
        if (gap !== this._gap) {
            this._gap = gap;
            this._track.style = `spacing: ${gap}px;`;
        }
        const distance = this._first.get_preferred_width(-1)[1] + gap;
        adjustment.ease(distance, {
            delay: MARQUEE_PAUSE,
            duration: Math.round(distance / MARQUEE_SPEED * 1000),
            mode: Clutter.AnimationMode.LINEAR,
            onComplete: () => {
                this._restart = true;
                this._sync();
            },
        });
    }
});

// ----- Progress: waves on the played part while playing -----
const WavySlider = GObject.registerClass(
class MaterialWavySlider extends Slider {
    _init(value) {
        super._init(value);
        this._playing = false;
        this._amplitude = 0;
        this._phase = 0;
        this._last = 0;
        this._timeline = new Clutter.Timeline({actor: this, duration: 1000, repeat_count: -1});
        this._timeline.connect('new-frame', () => this._step());
        this.connect('notify::mapped', () => this._syncTimeline());
        this.connect('destroy', () => this._timeline.stop());
    }

    setPlaying(playing) {
        this._playing = playing;
        // Without animations: still waves while playing
        if (!St.Settings.get().enable_animations) {
            this._amplitude = playing ? WAVE_AMPLITUDE : 0;
            this.queue_repaint();
        }
        this._syncTimeline();
    }

    // The waves move only while they are seen (and grow or flatten)
    _syncTimeline() {
        const moving = this.mapped && St.Settings.get().enable_animations &&
            (this._playing || this._amplitude > 0);
        if (moving && !this._timeline.is_playing()) {
            this._last = GLib.get_monotonic_time();
            this._timeline.start();
        } else if (!moving && this._timeline.is_playing()) {
            this._timeline.stop();
        }
    }

    _step() {
        const now = GLib.get_monotonic_time();
        const dt = Math.min((now - this._last) / 1000000, 0.1);
        this._last = now;
        this._phase = (this._phase + 2 * Math.PI * dt * WAVE_SPEED / WAVE_LENGTH) % (2 * Math.PI);
        const target = this._playing ? WAVE_AMPLITUDE : 0;
        const change = WAVE_AMPLITUDE * dt * 1000 / WAVE_FADE;
        this._amplitude = target > this._amplitude ? Math.min(target, this._amplitude + change)
            : Math.max(target, this._amplitude - change);
        this.queue_repaint();
        if (!this._playing && this._amplitude === 0)
            this._syncTimeline();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        if (this.get_text_direction() === Clutter.TextDirection.RTL) {
            cr.translate(width, 0);
            cr.scale(-1, 1);
        }
        const radius = this._handleRadius;
        const mid = height / 2;
        const line = this._barLevelHeight;
        const progress = this._maxValue > 0 ? Math.min(Math.max(this._value / this._maxValue, 0), 1) : 0;
        const thumbX = radius + (width - 2 * radius) * progress;
        const gap = THUMB_GAP + THUMB_WIDTH / 2 + line / 2;
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(line);

        // The rest: straight
        const restStart = thumbX + gap;
        const restEnd = width - line / 2;
        if (restEnd > restStart) {
            cr.moveTo(restStart, mid);
            cr.lineTo(restEnd, mid);
            cr.setSourceColor(this._barLevelColor);
            cr.stroke();
        }

        // The played part: waves up to the handle, up and down to the very end (every half pixel:
        // round, not a broken line)
        const start = line / 2;
        const end = thumbX - gap;
        if (end > start) {
            const y = x => mid + this._amplitude * Math.sin(2 * Math.PI * x / WAVE_LENGTH - this._phase);
            cr.moveTo(start, y(start));
            for (let x = Math.ceil(start); x < end; x += 0.5)
                cr.lineTo(x, y(x));
            cr.lineTo(end, y(end));
            cr.setSourceColor(this._barLevelActiveColor);
            cr.stroke();
        }

        // The handle
        cr.setLineWidth(THUMB_WIDTH);
        cr.moveTo(thumbX, mid - radius + THUMB_WIDTH / 2);
        cr.lineTo(thumbX, mid + radius - THUMB_WIDTH / 2);
        cr.setSourceColor(this.get_theme_node().get_foreground_color());
        cr.stroke();
        cr.$dispose();
    }
});

function controlButton(iconName, styleClass, callback) {
    const button = new St.Button({
        style_class: styleClass,
        can_focus: true,
        child: new St.Icon({icon_name: iconName}),
    });
    button.connect('clicked', () => callback());
    return button;
}

function roundIcon(file) {
    return Gio.FileIcon.new(Gio.File.new_for_path(GLib.build_filenamev([ICONS, file])));
}

function iconButton(file, styleClass, callback) {
    const button = controlButton('', styleClass, callback);
    button.child.gicon = roundIcon(file);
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
        this._chipCover = new Cover('material-media-chip-cover', 18);
        // Title then artist (lighter), scrolling when too long: the chip has a set width
        this._chipTitle = new Marquee('material-media-chip-title');
        this._chipTitle.x_expand = true;
        const text = this._chipTitle;
        // Rounded icons of our own (Adwaita's have sharp corners)
        this._chipPrev = iconButton('material-media-previous-symbolic.svg', 'material-media-chip-button',
            () => this._player?.previous());
        this._chipPlay = iconButton('material-media-play-symbolic.svg', 'material-media-chip-button material-media-chip-play',
            () => this._player?.playPause());
        this._chipNext = iconButton('material-media-next-symbolic.svg', 'material-media-chip-button',
            () => this._player?.next());
        const buttons = new St.BoxLayout({style_class: 'material-media-chip-buttons', y_align: Clutter.ActorAlign.CENTER});
        for (const button of [this._chipPrev, this._chipPlay, this._chipNext]) {
            buttons.add_child(button);
            button.connect('notify::hover', () => this._styleChipButtons());
        }
        chip.add_child(this._chipCover);
        chip.add_child(text);
        chip.add_child(buttons);
        // The part played fills the chip from behind the cover
        this._chipFill = new St.Widget({style_class: 'material-media-chip-fill',
            x_align: Clutter.ActorAlign.START, x_expand: true, y_expand: true});
        this._chipFrame = new St.Widget({layout_manager: new Clutter.BinLayout(), y_expand: true});
        this._chipFrame.add_child(this._chipFill);
        this._chipFrame.add_child(chip);
        this._chipFrame.connect('notify::width', () => this._chipProgress(false));
        this._chipTickId = 0;
        this._chipTicks = 0;
        this.add_child(this._chipFrame);
        // The menu opens on press: not on the chip's buttons, which have their own click
        this._clickGesture.connect('may-recognize',
            () => ![this._chipPrev, this._chipPlay, this._chipNext].some(button => button.hover));

        // Menu: a card, in the middle under the center island like the clock's (the island grows
        // into it, popups.js), not under the chip at the island's end
        const pointer = this.menu._boxPointer;
        const setPosition = pointer.setPosition.bind(pointer);
        pointer.setPosition = (actor, alignment) => {
            const island = Main.panel?._centerBox;
            if (island?.contains(actor))
                setPosition(island, 0.5);
            else
                setPosition(actor, alignment);
        };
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
        this._title = new Marquee('material-media-title');
        this._artist = new Marquee('material-media-artist');
        this._album = new Marquee('material-media-album');
        for (const label of [this._title, this._artist, this._album]) {
            label.y_align = Clutter.ActorAlign.START;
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
        this._lyricsShown = false;
        this._lyricsView.hide();
        // Laid out again (lines added, menu reopened, view growing): back on the current line at once,
        // not at the top
        for (const property of ['upper', 'page-size'])
            this._lyricsView.vadjustment.connect(`notify::${property}`, () => this._scrollLyrics(false));

        // Progress: elapsed, remaining
        this._progress = new St.BoxLayout({style_class: 'material-media-progress', orientation: Clutter.Orientation.VERTICAL});
        this._slider = new WavySlider(0);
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
        for (const button of [this._prev, this._play, this._next, this._shuffle, this._repeat, this._lyricsButton]) {
            button.connect('notify::hover', () => this._syncToggles());
            button.connect('notify::pressed', () => this._syncToggles());
        }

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
        this._appButton.connect('notify::hover', () => this._syncToggles());
        this._appButton.connect('notify::pressed', () => this._syncToggles());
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

        this.menu.connect('open-state-changed', (menu, open) => {
            this._tick(open);
            this._fitMenu();
        });
        // The card is as wide as the chip
        this.connect('notify::width', () => this._fitMenu());
        settings.connectObject('changed::panel-media-lyrics', () => this._syncLyrics(), this);
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._interface.connectObject('changed::color-scheme', () => this._applyPalette(), this);
        Main.uiGroup.connectObject('notify::style-class', () => this._applyPalette(), this);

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
            this._chipTick(false);
            this._slider.setPlaying(false);
            this._reveal(false);
            this.menu.close();
            return;
        }
        const playIcon = player.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._slider.setPlaying(player.playing);
        this._chipPlay.child.gicon = roundIcon(player.playing ? 'material-media-pause-symbolic.svg' : 'material-media-play-symbolic.svg');
        this._play.child.icon_name = playIcon;
        const artists = player.trackArtists.join(', ');
        const escape = t => GLib.markup_escape_text(t, -1);
        this._chipTitle.setText(artists ? `${player.trackTitle} · ${artists}` : player.trackTitle,
            `<span weight="600">${escape(player.trackTitle)}</span>` +
            (artists ? `<span alpha="70%">\u2002${escape(artists)}</span>` : ''));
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
        this._chipTick(player.playing);
        // Once filled: it opens at its width
        this._reveal(true);
    }

    // The chip and the dot before it open and close together
    _reveal(shown) {
        reveal(this, shown);
        if (this._dot)
            reveal(this._dot, shown);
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
        const p = this._hue ? palette(this._hue, dark, popupsBlurred()) : null;
        this._palette = p;
        const set = (actor, style) => (actor.style = p ? style : null);
        set(this.menu.box, `background-color: ${p?.surface}; color: ${p?.text};`);
        set(this._title, `color: ${p?.text};`);
        for (const label of [this._artist, this._album, this._elapsed, this._length, this._appName])
            set(label, `color: ${p?.variant};`);
        set(this, `background-color: ${p?.chip}; color: ${p?.text};`);
        set(this._chipFill, `background-color: ${p?.fill};`);
        this._styleChipButtons();
        const slider = `-barlevel-active-background-color: ${p?.accent}; -barlevel-background-color: ${p?.high}; color: ${p?.accent};`;
        set(this._slider, slider);
        set(this._volume, slider);
        set(this._volumeIcon, `color: ${p?.variant};`);
        this._syncToggles();
        this._styleLines();
    }

    // The chip's buttons light up under the pointer (in the cover's colors when there is one;
    // the theme's :hover otherwise)
    _styleChipButtons() {
        const p = this._palette;
        for (const button of [this._chipPrev, this._chipNext]) {
            button.style = p ? `color: ${p.text};${button.hover ? ` background-color: ${p.hover};` : ''}` : null;
        }
        this._chipPlay.style = p
            ? `background-color: ${this._chipPlay.hover ? p.accentHover : p.accent}; color: ${p.onAccent};` : null;
    }

    // The card's round buttons, in the cover's colors when there is one (the theme's otherwise):
    // a tonal circle under the pointer, stronger when pressed; toggles on in the accent
    _syncToggles() {
        const p = this._palette;
        const buttons = [this._prev, this._next, this._shuffle, this._repeat, this._lyricsButton, this._appButton];
        for (const button of buttons) {
            if (!p) {
                button.style = null;
                continue;
            }
            const lit = button.pressed || button.hover;
            if (button.checked)
                button.style = `background-color: ${lit ? p.fill : p.high}; color: ${p.accent};`;
            else
                button.style = `color: ${p.text};${lit ? ` background-color: ${button.pressed ? p.high : p.hover};` : ''}`;
        }
        this._play.style = p ? `background-color: ${this._play.pressed || this._play.hover
            ? p.accentHover : p.accent}; color: ${p.onAccent};` : null;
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

    _fitMenu() {
        if (this.menu.isOpen && this.width > 0 && !this.get_transition('width'))
            this.menu.box.width = this.width;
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
        this._askPosition();
    }

    _askPosition() {
        const player = this._player;
        if (!player)
            return;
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
                    this._chipProgress(false);
                } catch {}
            });
    }

    // The chip: its fill follows the estimated position, the real one is asked now and then
    _chipTick(playing) {
        if (this._chipTickId)
            GLib.source_remove(this._chipTickId);
        this._chipTickId = 0;
        this._chipTicks = 0;
        this._askPosition();
        this._chipProgress(false);
        if (!playing)
            return;
        this._chipTickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CHIP_TICK, () => {
            if (++this._chipTicks % CHIP_ASK === 0 && !this.menu.isOpen)
                this._askPosition();
            this._chipProgress(true);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _chipProgress(smooth) {
        const length = this._player?.length ?? 0;
        const fill = this._chipFill;
        fill.visible = length > 0;
        if (!fill.visible)
            return;
        // At 0 it is hidden behind the cover (and its inset), at the end it covers the whole chip
        const start = this._chipCover.x + this._chipCover.width + this._chipCover.x;
        const full = this._chipFrame.width;
        const ratio = Math.min(Math.max(this._estimate() / length, 0), 1);
        const width = Math.round(Math.min(start + ratio * (full - start), full));
        fill.remove_transition('width');
        if (smooth && this.mapped && St.Settings.get().enable_animations)
            fill.ease({width, duration: CHIP_TICK, mode: Clutter.AnimationMode.LINEAR});
        else
            fill.width = width;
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
        this._chipProgress(false);
        player.setPosition(position);
        this._followLyrics();
    }

    // ----- Lyrics -----
    async _syncLyrics() {
        const on = this._settings.get_boolean('panel-media-lyrics');
        this._lyricsButton.checked = on;
        this._syncToggles();
        const player = this._player;
        this._revealLyrics(on && Boolean(player));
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
        this._styleLines();
        this._followLyrics();
        this._scrollLyrics(false);
    }

    // The lyrics open and close in height (and fade), when they are turned on or off with the menu open
    _revealLyrics(shown) {
        if (shown === this._lyricsShown)
            return;
        this._lyricsShown = shown;
        const view = this._lyricsView;
        const from = view.visible ? view.height : 0;
        view.remove_transition('height');
        view.remove_transition('opacity');
        const done = () => {
            view.height = -1;
            view.clip_to_allocation = false;
        };
        if (!this.menu.isOpen || !view.get_parent()?.mapped || !St.Settings.get().enable_animations) {
            done();
            view.opacity = 255;
            view.visible = shown;
            return;
        }
        view.clip_to_allocation = true;
        if (shown) {
            view.opacity = 0;
            view.show();
            const [, natural] = view.get_preferred_height(view.width);
            view.height = from;
            view.ease({height: natural, opacity: 255, duration: 350, mode: Clutter.AnimationMode.EASE_OUT_QUINT,
                onStopped: done});
        } else {
            view.height = from;
            view.ease({height: 0, opacity: 0, duration: 200, mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onStopped: finished => {
                    done();
                    if (finished)
                        view.hide();
                }});
        }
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
        this._scrollLyrics(true);
    }

    // The current line in the middle (smooth when it changes, at once when the view is laid out
    // again). Not before the lines have their place: they would all be at the top.
    _scrollLyrics(smooth) {
        if (!this._synced || !this._lines.length || !this._lyricsView.visible)
            return;
        // (has_allocation() is false while a relayout is pending: the current line's new style
        // asks for one. Its last place is good enough, a new layout moves it again)
        const line = this._lines[Math.max(this._current, 0)].button;
        const {y1, y2} = line.get_allocation_box();
        if (!(y2 > y1))
            return;
        const adjustment = this._lyricsView.vadjustment;
        const target = Math.max(0, Math.min(line.y + line.height / 2 - adjustment.page_size / 2,
            adjustment.upper - adjustment.page_size));
        if (smooth) {
            adjustment.ease(target, {duration: 350, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        } else {
            adjustment.remove_transition('value');
            adjustment.value = target;
        }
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
        if (this._chipTickId)
            GLib.source_remove(this._chipTickId);
        this._chipTickId = 0;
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
            // The dot between the clock and the chip, shown with the chip
            const dot = new St.Bin({
                style_class: 'material-media-dot-box',
                y_align: Clutter.ActorAlign.CENTER,
                child: new St.Widget({style_class: 'material-media-dot'}),
            });
            center.insert_child_below(dot, this._indicator.container);
            reveal(dot, this._indicator._materialShown === true);
            this._indicator._dot = dot;
            this._indicator.connect('destroy', () => dot.destroy());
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
