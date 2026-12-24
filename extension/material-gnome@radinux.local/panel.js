// Material You top bar (the islands' style is in the shell theme):
// - full bar (setting panel-style): always, never ("islands"), or ("auto") while a window of the
//   active workspace is maximized or fullscreen on the primary monitor. The islands never change
//   size (nor does the space kept for the bar: maximized windows are not resized):
//   a bar of the surface color unfolds behind them, from the bar's shape to the screen's edges,
//   and folds back, the islands rising by half of their top margin to sit in its middle;
//   "material-attached" on the bar while it is there;
// - "material-active" on the active workspace dot: the theme colors it with primary;
// - quick settings: when a submenu opens, GNOME darkens the rest (-40 %); in the light style
//   that turns into a dirty grey, so the light style has no veil at all;
// - battery: a simple bar and the percentage in the right island (hidden without a battery);
// - privacy: a green chip with a camera and/or a microphone while one is in use (start of the
//   right island; GNOME's own indicators are in the quick settings, which live in the dock);
// - clock menu (the notifications are in the dock, notifications.js): no weather nor world clocks, centered
//   on the screen (not under the clock, which the media chip pushes aside).
import Gvc from 'gi://Gvc';
import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import UPower from 'gi://UPowerGlib';
import Gettext from 'gettext';

import {loadInterfaceXML} from 'resource:///org/gnome/shell/misc/fileUtils.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {reveal} from './reveal.js';

const ATTACHED = 'material-attached';
const BAR_TIME = 350; // ms, the full bar unfolding or folding back
const ACTIVE_DOT = 'material-active';
const DIM_DARK = -0.4;  // GNOME's value
const DIM_LIGHT = 0;    // the light style: no veil (lightening washed the tiles out)
const BATTERY_ROLE = 'materialBattery';
const PRIVACY_ROLE = 'materialPrivacy';
// They show the input level without recording: not counted (as in GNOME, status/volume.js)
const LEVEL_APPS = ['org.gnome.VolumeControl', 'org.PulseAudio.pavucontrol'];
const shellGettext = Gettext.domain('gnome-shell').gettext;
const BATTERY_LOW = 15;  // %, discharging: the bar turns to the error color
// The battery as GNOME's quick settings read it (status/system.js)
const PowerProxy = Gio.DBusProxy.makeProxyWrapper(loadInterfaceXML('org.freedesktop.UPower.Device'));

// Camera and microphone in use, read like GNOME's indicators: Shell.CameraMonitor for the
// cameras, the mixer for the microphone (an app recording from a running source; a muted
// microphone is no privacy concern and does not count)
const PrivacyIndicator = GObject.registerClass(
class MaterialPrivacyIndicator extends PanelMenu.Button {
    _init() {
        super._init(0.5, 'Privacy', true);
        this.set({reactive: false, can_focus: false, track_hover: false});
        this.add_style_class_name('material-privacy');
        const chip = new St.BoxLayout({style_class: 'material-privacy-chip'});
        this._camera = new St.Icon({
            icon_name: 'camera-web-symbolic',
            style_class: 'material-privacy-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._mic = new St.Icon({
            icon_name: 'audio-input-microphone-symbolic',
            style_class: 'material-privacy-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        chip.add_child(this._camera);
        chip.add_child(this._mic);
        this.add_child(chip);

        this._cameraMonitor = new Shell.CameraMonitor();
        this._cameraMonitor.connectObject('notify::cameras-in-use', () => this._sync(), this);
        this._control = Volume.getMixerControl();
        this._control.connectObject(
            'state-changed', () => this._watchSource(),
            'default-source-changed', () => this._watchSource(),
            'stream-added', () => this._sync(),
            'stream-removed', () => this._sync(),
            'stream-changed', () => this._sync(), this);
        this._source = null;
        this._watchSource();
        this.connect('destroy', () => {
            this._cameraMonitor.disconnectObject(this);
            this._control.disconnectObject(this);
            this._source?.disconnectObject(this);
            this._source = null;
        });
    }

    _watchSource() {
        this._source?.disconnectObject(this);
        this._source = this._control.get_state() === Gvc.MixerControlState.READY
            ? this._control.get_default_source() : null;
        this._source?.connectObject('notify::is-muted', () => this._sync(), this);
        this._sync();
    }

    _micInUse() {
        if (!this._source || this._source.is_muted)
            return false;
        return this._control.get_sources().some(s => s.state === Gvc.MixerStreamState.RUNNING) &&
            this._control.get_source_outputs().some(o => !LEVEL_APPS.includes(o.get_application_id()));
    }

    _sync() {
        this._camera.visible = this._cameraMonitor.cameras_in_use;
        this._mic.visible = this._micInUse();
        reveal(this, this._camera.visible || this._mic.visible);
    }
});

// Battery level as a bar, then the percentage. The bar is drawn (a pill track, the level cut
// inside it, so a low level stays a slice of the pill): its colors come from the theme, `color`
// for the level (on_surface, primary while charging, error when low) and -track-color.
const BatteryBar = GObject.registerClass(
class MaterialBatteryBar extends PanelMenu.Button {
    _init() {
        super._init(0.5, 'Battery', true);
        this.set({reactive: false, can_focus: false, track_hover: false});
        this.add_style_class_name('material-battery');
        this._level = 0;
        const box = new St.BoxLayout({style_class: 'material-battery-box', y_align: Clutter.ActorAlign.CENTER});
        this._bar = new St.DrawingArea({style_class: 'material-battery-bar', y_align: Clutter.ActorAlign.CENTER});
        this._bar.connect('repaint', area => this._draw(area));
        this._label = new St.Label({style_class: 'material-battery-label', y_align: Clutter.ActorAlign.CENTER});
        box.add_child(this._bar);
        box.add_child(this._label);
        this.add_child(box);
        this.hide();

        this._proxy = null;
        this._cancellable = new Gio.Cancellable();
        new PowerProxy(Gio.DBus.system, 'org.freedesktop.UPower',
            '/org/freedesktop/UPower/devices/DisplayDevice', (proxy, error) => {
                if (error) {
                    if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`Material GNOME: no battery information (${error.message})`);
                    return;
                }
                this._proxy = proxy;
                proxy.connectObject('g-properties-changed', () => this._sync(), this);
                this._sync();
            }, this._cancellable);
        this.connect('destroy', () => {
            this._cancellable.cancel();
            this._proxy?.disconnectObject(this);
            this._proxy = null;
        });
    }

    _sync() {
        const proxy = this._proxy;
        // No battery (desktop computer): nothing shown
        if (!proxy?.IsPresent) {
            this.hide();
            return;
        }
        this.show();
        this._level = Math.clamp(Math.round(proxy.Percentage), 0, 100);
        const charging = [UPower.DeviceState.CHARGING, UPower.DeviceState.PENDING_CHARGE,
            UPower.DeviceState.FULLY_CHARGED].includes(proxy.State);
        const low = !charging && this._level <= BATTERY_LOW;
        for (const [name, on] of [['charging', charging], ['low', low]]) {
            if (on)
                this._bar.add_style_class_name(name);
            else
                this._bar.remove_style_class_name(name);
        }
        // As in GNOME's quick settings (its translation: "83 %" in French)
        this._label.text = shellGettext('%d\u2009%%').format(this._level);
        this.accessible_name = this._label.text;
        this._bar.queue_repaint();
    }

    _draw(area) {
        const node = area.get_theme_node();
        const [width, height] = area.get_surface_size();
        const cr = area.get_context();
        const radius = height / 2;
        const pill = () => {
            cr.newSubPath();
            cr.arc(radius, radius, radius, Math.PI / 2, 3 * Math.PI / 2);
            cr.arc(width - radius, radius, radius, -Math.PI / 2, Math.PI / 2);
            cr.closePath();
        };
        // (Clutter.cairo_set_source_color is gone in GNOME 51)
        const source = c => cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, c.alpha / 255);
        const [hasTrack, track] = node.lookup_color('-track-color', false);
        if (hasTrack) {
            source(track);
            pill();
            cr.fill();
        }
        pill();
        cr.clip();
        source(node.get_foreground_color());
        cr.rectangle(0, 0, width * this._level / 100, height);
        cr.fill();
        cr.$dispose();
    }
});

// GNOME's _setDimmed (quickSettings.js), with a direction that depends on the style
function setDimmed(dim) {
    const light = St.Settings.get().color_scheme !== St.SystemColorScheme.PREFER_DARK;
    const val = Math.round(127 * (1 + (dim ? 1 : 0) * (light ? DIM_LIGHT : DIM_DARK)));
    const color = new Cogl.Color({red: val, green: val, blue: val, alpha: 255});
    this._boxPointer.ease_property('@effects.dim.brightness', color, {
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        duration: BoxPointer.POPUP_ANIMATION_TIME,
        onStopped: () => (this._dimEffect.enabled = dim),
    });
    this._dimEffect.enabled = true;
}

function isMaximized(win) {
    if (typeof win.is_maximized === 'function')
        return win.is_maximized();
    return Boolean(win.maximized_vertically && win.maximized_horizontally);
}

// The dots container: the descendant of the Activities button whose children have a `_dot`.
function findWorkspaceIndicators(actor) {
    if (!actor)
        return null;
    const children = actor.get_children();
    if (children.length > 0 && children.every(c => c._dot))
        return actor;
    for (const child of children) {
        const found = findWorkspaceIndicators(child);
        if (found)
            return found;
    }
    return null;
}

// Clock menu placed by GNOME under its source, then moved to the middle of the screen
export function centeredReposition(box) {
    BoxPointer.BoxPointer.prototype._reposition.call(this, box);
    const monitor = Main.layoutManager.findMonitorForActor(this._sourceActor) ?? Main.layoutManager.primaryMonitor;
    const parent = this.get_parent();
    if (!monitor || !parent)
        return;
    const [, , natWidth] = this.get_preferred_size();
    const [parentX] = parent.get_transformed_position();
    if (!Number.isFinite(parentX))
        return;
    box.set_origin(Math.floor(monitor.x + (monitor.width - natWidth) / 2 - parentX), box.y1);
}

export class MaterialPanel {
    constructor(settings) {
        this._settings = settings;
        this._windowSignals = new Map();
        this._dotSignals = new Map();
        this._signals = [];
        const connect = (obj, sig, cb) => this._signals.push([obj, obj.connect(sig, cb)]);
        connect(settings, 'changed::panel-style', () => this._update());

        // Full bar: behind the islands, under the panel box (above the windows); its own
        // geometry, eased from the bar's shape (0) to the panel box's (1)
        const panelBox = Main.layoutManager.panelBox;
        this._bar = new St.Widget({style_class: 'material-panel-bar', opacity: 0, visible: false});
        Main.layoutManager.uiGroup.insert_child_below(this._bar, panelBox);
        this._barShown = 0;
        this._attached = false;
        connect(panelBox, 'notify::allocation', () => this._placeBar());
        connect(panelBox, 'notify::visible', () => this._placeBar());
        connect(panelBox, 'notify::translation-y', () => this._placeBar());
        connect(Main.panel, 'notify::allocation', () => this._placeBar());
        connect(Main.sessionMode, 'updated', () => this._update());

        // Full bar when a window is maximized
        connect(global.display, 'window-created', (_d, win) => this._watch(win));
        connect(global.display, 'restacked', () => this._update());
        connect(global.workspace_manager, 'active-workspace-changed', () => this._update());
        connect(Main.overview, 'showing', () => this._update());
        connect(Main.overview, 'hidden', () => this._update());
        for (const actor of global.get_window_actors())
            this._watch(actor.meta_window);
        this._update();

        // Quick settings: no grey veil in the light style
        this._qsMenu = Main.panel.statusArea.quickSettings?.menu;
        if (this._qsMenu?._dimEffect && typeof this._qsMenu._setDimmed === 'function')
            this._qsMenu._setDimmed = setDimmed;
        else
            this._qsMenu = null;

        // Battery bar: on the right, where the quick settings were (they go to the dock)
        const right = Main.panel._rightBox;
        const qs = Main.panel.statusArea.quickSettings?.container;
        const index = qs && qs.get_parent() === right ? right.get_children().indexOf(qs) : -1;
        this._battery = new BatteryBar();
        Main.panel.addToStatusArea(BATTERY_ROLE, this._battery, index, 'right');
        // Privacy chip: first in the right island
        this._privacy = new PrivacyIndicator();
        Main.panel.addToStatusArea(PRIVACY_ROLE, this._privacy, 0, 'right');

        // Clock menu: no weather and no world clocks (GNOME shows them again whenever they change)
        this._hiddenCards = [Main.panel.statusArea.dateMenu?._weatherItem, Main.panel.statusArea.dateMenu?._clocksItem]
            .filter(Boolean);
        for (const card of this._hiddenCards) {
            connect(card, 'notify::visible', () => card.visible && card.hide());
            card.hide();
        }
        this._datePointer = Main.panel.statusArea.dateMenu?.menu?._boxPointer ?? null;
        if (this._datePointer)
            this._datePointer._reposition = centeredReposition;

        // Active workspace dot
        this._indicators = findWorkspaceIndicators(Main.panel.statusArea.activities);
        if (this._indicators) {
            connect(this._indicators, 'child-added', (_a, child) => this._watchDot(child));
            connect(this._indicators, 'child-removed', (_a, child) => this._unwatchDot(child));
            for (const dot of this._indicators.get_children())
                this._watchDot(dot);
        }
    }

    _watch(win) {
        if (!win || this._windowSignals.has(win))
            return;
        const ids = [
            win.connect('size-changed', () => this._update()),
            win.connect('notify::minimized', () => this._update()),
            win.connect('notify::fullscreen', () => this._update()),
            win.connect('workspace-changed', () => this._update()),
            win.connect('unmanaged', () => {
                this._unwatch(win);
                this._update();
            }),
        ];
        this._windowSignals.set(win, ids);
    }

    _unwatch(win) {
        const ids = this._windowSignals.get(win);
        if (!ids)
            return;
        for (const id of ids)
            win.disconnect(id);
        this._windowSignals.delete(win);
    }

    _update() {
        if (!Main.panel)
            return;
        const style = this._settings.get_string('panel-style');
        const session = !Main.sessionMode.isLocked && !Main.sessionMode.isGreeter;
        let attached = session && style === 'full';
        if (session && style === 'auto' && !Main.overview.visible) {
            const ws = global.workspace_manager.get_active_workspace();
            const primary = Main.layoutManager.primaryIndex;
            attached = ws.list_windows().some(win =>
                win.get_monitor() === primary &&
                !win.minimized &&
                win.showing_on_its_workspace() &&
                (isMaximized(win) || win.fullscreen));
        }
        if (attached)
            Main.panel.add_style_class_name(ATTACHED);
        else
            Main.panel.remove_style_class_name(ATTACHED);
        if (attached === this._attached)
            return;
        this._attached = attached;
        this._foldBar(attached ? 1 : 0);
    }

    // Unfolds (1) or folds back (0) the full bar, from where it is
    _foldBar(to) {
        this._barTimeline?.stop();
        this._barTimeline = null;
        const from = this._barShown;
        if (!St.Settings.get().enable_animations || !this._bar.mapped && to === 1 && !Main.panel.mapped) {
            this._barShown = to;
            this._placeBar();
            return;
        }
        const timeline = new Clutter.Timeline({actor: this._bar, duration: BAR_TIME * Math.abs(to - from)});
        timeline.set_progress_mode(Clutter.AnimationMode.EASE_OUT_CUBIC);
        timeline.connect('new-frame', () => {
            this._barShown = from + (to - from) * timeline.get_progress();
            this._placeBar();
        });
        timeline.connect('completed', () => {
            this._barShown = to;
            this._barTimeline = null;
            this._placeBar();
        });
        this._barTimeline = timeline;
        timeline.start();
    }

    _placeBar() {
        const bar = this._bar, box = Main.layoutManager.panelBox, panel = Main.panel;
        const t = this._barShown;
        const mix = (a, b) => a + (b - a) * t;
        // The islands float below a top margin with none under them: on the full bar the panel
        // rises by half of it, to sit in the bar's middle
        const below = box.height - panel.y - panel.height;
        panel.translation_y = Math.round(mix(0, (below - panel.y) / 2));
        bar.visible = t > 0 && box.visible && panel.visible;
        if (!bar.visible)
            return;
        // The bar's shape: the panel inside the panel box (its margins around it)
        bar.set_position(Math.round(box.x + mix(panel.x, 0)), Math.round(box.y + mix(panel.y, 0)));
        bar.set_size(Math.round(mix(panel.width, box.width)), Math.round(mix(panel.height, box.height)));
        bar.translation_y = box.translation_y;
        bar.opacity = Math.round(255 * Math.min(1, t * 2));
        const radius = Math.round(mix(panel.height / 2, 0));
        bar.style = `border-radius: ${radius}px;`;
    }

    _watchDot(dot) {
        if (!dot?._dot || this._dotSignals.has(dot))
            return;
        const update = () => {
            if (dot.expansion > 0.5)
                dot._dot.add_style_class_name(ACTIVE_DOT);
            else
                dot._dot.remove_style_class_name(ACTIVE_DOT);
        };
        this._dotSignals.set(dot, dot.connect('notify::expansion', update));
        update();
    }

    _unwatchDot(dot) {
        const id = this._dotSignals.get(dot);
        if (id === undefined)
            return;
        dot.disconnect(id);
        this._dotSignals.delete(dot);
    }

    destroy() {
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        for (const win of [...this._windowSignals.keys()])
            this._unwatch(win);
        for (const dot of [...this._dotSignals.keys()]) {
            dot._dot?.remove_style_class_name(ACTIVE_DOT);
            this._unwatchDot(dot);
        }
        this._indicators = null;
        for (const card of this._hiddenCards ?? [])
            card._sync?.(); // shown again if GNOME has weather or Clocks
        this._hiddenCards = null;
        if (this._datePointer)
            delete this._datePointer._reposition; // back to GNOME's (prototype)
        this._datePointer = null;
        this._battery?.destroy();
        this._battery = null;
        this._privacy?.destroy();
        this._privacy = null;
        if (this._qsMenu)
            delete this._qsMenu._setDimmed; // back to GNOME's (prototype)
        this._qsMenu = null;
        Main.panel?.remove_style_class_name(ATTACHED);
        if (Main.panel)
            Main.panel.translation_y = 0;
        this._barTimeline?.stop();
        this._barTimeline = null;
        this._bar?.destroy();
        this._bar = null;
    }
}
