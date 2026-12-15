// Media controls in the center island of the top bar (setting panel-media), for every MPRIS player
// on the session bus:
// - a chip after the clock while something plays or is paused: round cover, title, play/pause;
// - its menu: large cover, title and artist (a click raises the app), progress (seekable when the
//   player allows it), previous / play-pause / next, and the other players to switch to.
// The player shown is the last one that started playing (or the one picked in the menu).
// Players are followed here rather than with GNOME's list (ui/mpris.js), which drops for good a
// player whose properties it could not read when it appeared (some take their bus name before
// exporting their objects: a Java player, for one).
import Clutter from 'gi://Clutter';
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
const TICK = 1000;     // ms, progress while the menu is open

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

function controlButton(iconName, styleClass, callback) {
    const button = new St.Button({
        style_class: styleClass,
        can_focus: true,
        child: new St.Icon({icon_name: iconName}),
    });
    button.connect('clicked', () => callback());
    return button;
}

const MediaIndicator = GObject.registerClass(
class MaterialMediaIndicator extends PanelMenu.Button {
    _init() {
        super._init(0.5, _('Media'));
        this.add_style_class_name('material-media');
        this._covers = new Covers();
        this._order = []; // players, the last one that started playing first
        this._player = null;
        this._coverUrl = null;
        this._tickId = 0;

        // Chip
        const chip = new St.BoxLayout({style_class: 'material-media-chip', y_align: Clutter.ActorAlign.CENTER});
        this._chipCover = new Cover('material-media-chip-cover', 14);
        this._chipTitle = new St.Label({style_class: 'material-media-chip-title', y_align: Clutter.ActorAlign.CENTER});
        this._chipTitle.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._chipPlay = controlButton('media-playback-start-symbolic', 'material-media-chip-button',
            () => this._player?.playPause());
        chip.add_child(this._chipCover);
        chip.add_child(this._chipTitle);
        chip.add_child(this._chipPlay);
        this.add_child(chip);
        // The menu opens on press: not on the play/pause button, which has its own click
        this._clickGesture.connect('may-recognize', () => !this._chipPlay.hover);

        // Menu
        this.menu.box.add_style_class_name('material-media-menu');
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        item.add_style_class_name('material-media-item');
        const card = new St.BoxLayout({style_class: 'material-media-card', orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        item.add_child(card);
        this.menu.addMenuItem(item);

        const head = new St.Button({style_class: 'material-media-head', can_focus: true, x_expand: true});
        const headBox = new St.BoxLayout({x_expand: true});
        head.set_child(headBox);
        head.connect('clicked', () => {
            this._player?.raise();
            this.menu.close();
        });
        this._art = new Cover('material-media-art', 40);
        const info = new St.BoxLayout({style_class: 'material-media-info', orientation: Clutter.Orientation.VERTICAL,
            y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this._title = new St.Label({style_class: 'material-media-title'});
        this._artist = new St.Label({style_class: 'material-media-artist'});
        for (const label of [this._title, this._artist])
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const appRow = new St.BoxLayout({style_class: 'material-media-app'});
        this._appIcon = new St.Icon({style_class: 'material-media-app-icon', icon_size: 14});
        this._appName = new St.Label({style_class: 'material-media-app-name', y_align: Clutter.ActorAlign.CENTER});
        appRow.add_child(this._appIcon);
        appRow.add_child(this._appName);
        info.add_child(this._title);
        info.add_child(this._artist);
        info.add_child(appRow);
        headBox.add_child(this._art);
        headBox.add_child(info);
        card.add_child(head);

        this._progress = new St.BoxLayout({style_class: 'material-media-progress', orientation: Clutter.Orientation.VERTICAL});
        this._slider = new Slider(0);
        this._slider.add_style_class_name('material-media-slider');
        this._slider.connect('drag-begin', () => (this._seeking = true));
        this._slider.connect('drag-end', () => {
            this._seeking = false;
            this._seek(this._slider.value);
        });
        const times = new St.BoxLayout({style_class: 'material-media-times'});
        this._elapsed = new St.Label({style_class: 'material-media-time', x_expand: true});
        this._length = new St.Label({style_class: 'material-media-time'});
        times.add_child(this._elapsed);
        times.add_child(this._length);
        this._progress.add_child(this._slider);
        this._progress.add_child(times);
        card.add_child(this._progress);

        const controls = new St.BoxLayout({style_class: 'material-media-controls', x_align: Clutter.ActorAlign.CENTER});
        this._prev = controlButton('media-skip-backward-symbolic', 'material-media-control', () => this._player?.previous());
        this._play = controlButton('media-playback-start-symbolic', 'material-media-control material-media-play',
            () => this._player?.playPause());
        this._next = controlButton('media-skip-forward-symbolic', 'material-media-control', () => this._player?.next());
        controls.add_child(this._prev);
        controls.add_child(this._play);
        controls.add_child(this._next);
        card.add_child(controls);

        this._players = new St.BoxLayout({style_class: 'material-media-players', x_align: Clutter.ActorAlign.CENTER});
        card.add_child(this._players);

        this.menu.connect('open-state-changed', (menu, open) => this._tick(open));

        this._source = new Players(player => this._added(player), player => this._removed(player));
        this._sync();
    }

    get player() {
        return this._player;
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
        this._player = player;
        this.visible = Boolean(player);
        if (!player) {
            this.menu.close();
            return;
        }
        const playIcon = player.status === 'Playing' ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._chipPlay.child.icon_name = playIcon;
        this._play.child.icon_name = playIcon;
        this._chipTitle.text = player.trackTitle;
        this._title.text = player.trackTitle;
        this._artist.text = player.trackArtists.join(', ');
        this._appIcon.gicon = player.app?.get_icon() ?? new Gio.ThemedIcon({name: 'audio-x-generic-symbolic'});
        this._appName.text = player.app?.get_name() ?? player.identity;
        this._prev.reactive = Boolean(player.canGoPrevious);
        this._next.reactive = Boolean(player.canGoNext);
        this._syncCover(player);
        this._syncPlayers(players);
        this._syncProgress();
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
        const path = await this._covers.path(url);
        if (this._coverUrl !== url || this._player !== player || !path)
            return;
        this._chipCover.show(path);
        this._art.show(path);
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
                toggle_mode: false,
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
    _tick(open) {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
        if (!open)
            return;
        this._syncProgress();
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK, () => {
            this._syncProgress();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Position is not announced by the players: asked while the menu is open
    _syncProgress() {
        const player = this._player;
        const length = player?.length ?? 0;
        this._progress.visible = length > 0;
        if (!player || !(length > 0) || !this.menu.isOpen)
            return;
        this._slider.reactive = player.canSeek;
        this._length.text = time(length);
        Gio.DBus.session.call(player.busName, PLAYER_PATH, 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [PLAYER_IFACE, 'Position']), new GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE, 1000, null, (connection, result) => {
                try {
                    const position = Number(unpack(connection.call_finish(result).deepUnpack()[0]));
                    if (this._player !== player || this._seeking)
                        return;
                    this._elapsed.text = time(position);
                    this._slider.value = Math.min(Math.max(position / length, 0), 1);
                } catch {}
            });
    }

    _seek(value) {
        const player = this._player;
        const length = player?.length ?? 0;
        if (!player || !(length > 0) || !player.trackId)
            return;
        const position = Math.round(value * length);
        this._elapsed.text = time(position);
        player.setPosition(position);
    }

    destroy() {
        this._tick(false);
        for (const player of this._order)
            player.disconnectObject(this);
        this._order = [];
        this._source.destroy();
        this._source = null;
        this._covers.destroy();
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
            this._indicator = new MediaIndicator();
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
