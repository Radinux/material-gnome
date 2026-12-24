// Material You Alt+Tab: the windows as a deck of cards. The selected one in front, the others
// stacked behind it (each step smaller, dimmer, up and to the right), the whole deck slightly
// turned; the wallpaper behind is blurred and dimmed, the front window's icon and title under it.
// Tab shuffles: the front card slides out to the side and goes under the deck while the others
// come one step forward (Shift+Tab: the bottom card comes out and back to the front). Opening, the
// windows fly from their place into the deck; on release, the chosen one flies back to its place.
// Keeps GNOME's logic (keyboard, click, scroll, W to close, current workspace only according to
// org.gnome.shell.window-switcher); only the display changes.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as SwitcherPopup from 'resource:///org/gnome/shell/ui/switcherPopup.js';

import {actorTarget} from './warmup.js';

const CARD_WIDTH = 0.5;    // the front window fits in this part of the screen's width…
const CARD_HEIGHT = 0.55;  // … and height
const STEP_X = 0.04;       // each card behind: this part of the screen to the right…
const STEP_Y = 0.035;      // … and up
const STEP_SCALE = 0.92;   // … and this scale
const STEP_DIM = 28;       // … and this much less opaque
const DEPTH = 6;           // cards seen behind the front one
const TILT = -14;          // degrees: the deck turned around the vertical axis
const OUT_X = 0.62;        // shuffling: the front card slides out by this part of its width
const SHUFFLE_TIME = 380;  // ms for a step of the deck
const OUT_TIME = 170;      // ms for the card going out, then under the deck
const OPEN_TIME = 420;     // ms: the windows fly into the deck…
const CLOSE_TIME = 260;    // ms: … and back to their place
const BLUR_RADIUS = 48;
const BLUR_BRIGHTNESS = 0.55;
const BACKDROP_FADE_TIME = 120; // ms, the blurred wallpaper coming in
const CARD_RADIUS = 16;    // px, the cards' corners (as .material-switcher-card's, for its shadow)
const ROUND_BELOW = 1.15;  // the corners are cut below this scale: above it (flying from or to the
                           // window's place) the cut would be drawn at the card's size and blurred
const LABEL_GAP = 28;      // px between the front card and its title
const TITLE_ICON_SIZE = 24;
// Shortcuts taken over: Alt+Tab (switch-applications in GNOME) and switching between windows
const BINDINGS = [
    'switch-applications', 'switch-applications-backward',
    'switch-windows', 'switch-windows-backward',
];

// The backdrop's blur, of the wallpapers it shows
function blur() {
    return new Shell.BlurEffect({mode: Shell.BlurMode.ACTOR, radius: BLUR_RADIUS, brightness: BLUR_BRIGHTNESS});
}

// The thumbnail's corners cut round (antialiased), on its own offscreen picture
const ROUND_DECLARATIONS = 'uniform vec2 size;\nuniform float radius;\n';
const ROUND_CODE = `
vec2 p = cogl_tex_coord_in[0].xy * size;
vec2 q = abs(p - 0.5 * size) - (0.5 * size - radius);
float d = length(max(q, 0.0)) - radius;
cogl_color_out *= clamp(0.5 - d, 0.0, 1.0);
`;

const RoundedCorners = GObject.registerClass(
class MaterialRoundedCorners extends Clutter.ShaderEffect {
    vfunc_get_static_snippet() {
        return Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, ROUND_DECLARATIONS, ROUND_CODE);
    }

    setShape(width, height, radius) {
        this.set_uniform_float('size', 2, [width, height]);
        this.set_uniform_float('radius', 1, [Math.min(radius, width / 2, height / 2)]);
    }
});

// Thumbnail cropped to the window frame (same method as the dock previews), fitted in width x height
function thumbnail(win, width, height) {
    const bin = new St.Widget({
        style_class: 'material-switcher-thumb',
        layout_manager: new Clutter.BinLayout(),
        width,
        height,
    });
    const actor = win.get_compositor_private();
    const frame = win.get_frame_rect();
    const buffer = win.get_buffer_rect();
    if (!actor || frame.width <= 0 || frame.height <= 0)
        return bin;
    const scale = Math.min(width / frame.width, height / frame.height, 1);
    const holder = new St.Widget({
        width: Math.round(frame.width * scale),
        height: Math.round(frame.height * scale),
        clip_to_allocation: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });
    holder.add_child(new Clutter.Clone({
        source: actor,
        x: Math.round((buffer.x - frame.x) * scale),
        y: Math.round((buffer.y - frame.y) * scale),
        width: Math.round(buffer.width * scale),
        height: Math.round(buffer.height * scale),
    }));
    bin.round = new RoundedCorners();
    bin.round.setShape(holder.width, holder.height, CARD_RADIUS);
    holder.add_effect(bin.round);
    bin.add_child(holder);
    return bin;
}

// App icon and title, then the card: the thumbnail in a surface of the screen's shape
const mod = (a, b) => ((a % b) + b) % b;

// A card of the deck: the window's thumbnail at the card's size
const WindowCard = GObject.registerClass(
class MaterialWindowCard extends St.Button {
    _init(win, width, height) {
        super._init({style_class: 'material-switcher-card', reactive: true, can_focus: false, width, height});
        this.window = win;
        this.app = Shell.WindowTracker.get_default().get_window_app(win);
        this.set_child(thumbnail(win, width, height));
        this.set_pivot_point(0.5, 0.5);
        const round = this.child.round;
        if (round)
            this.connect('notify::scale-x', () => (round.enabled = this.scale_x < ROUND_BELOW));
        this._move = 0; // its moves: a shuffle in two steps is dropped by a newer one
    }
});

const Deck = GObject.registerClass(
class MaterialDeck extends SwitcherPopup.SwitcherList {
    _init(windows) {
        super._init(false);
        this.add_style_class_name('material-switcher');
        // The cards are placed by us: no scroll view, no row, no arrows
        this._scrollView.set_child(null);
        this._scrollView.destroy();
        this._list.destroy();
        this._leftArrow.destroy();
        this._rightArrow.destroy();
        this._cards = new St.Widget({layout_manager: new Clutter.FixedLayout()});
        this.add_child(this._cards);

        this._label = new St.BoxLayout({style_class: 'material-switcher-label'});
        this._labelIcon = new St.Bin({y_align: Clutter.ActorAlign.CENTER});
        this._labelText = new St.Label({style_class: 'material-switcher-title', y_align: Clutter.ActorAlign.CENTER});
        this._labelText.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._label.add_child(this._labelIcon);
        this._label.add_child(this._labelText);
        this.add_child(this._label);

        const monitor = Main.layoutManager.primaryMonitor;
        this.icons = [];
        for (const win of windows) {
            const frame = win.get_frame_rect();
            const scale = Math.min(monitor.width * CARD_WIDTH / Math.max(frame.width, 1),
                monitor.height * CARD_HEIGHT / Math.max(frame.height, 1), 1);
            const card = new WindowCard(win, Math.max(1, Math.round(frame.width * scale)),
                Math.max(1, Math.round(frame.height * scale)));
            card.connect('clicked', () => this._itemActivated(this._items.indexOf(card)));
            this._cards.add_child(card);
            this._items.push(card);
            this.icons.push(card);
            win.connectObject('unmanaged', w => this._removeWindow(w), this);
        }
        this._front = -1;
        this.opened = false;
        this.connect('destroy', () => this.icons.forEach(card => card.window.disconnectObject(this)));
    }

    _removeWindow(win) {
        const index = this.icons.findIndex(card => card.window === win);
        if (index === -1)
            return;
        this.icons.splice(index, 1);
        if (index < this._front)
            this._front--;
        this.removeItem(index);
    }

    // A window closed (W, or by itself): the deck closes up
    removeItem(index) {
        super.removeItem(index);
        if (this.opened && this._items.length)
            this._layout(SHUFFLE_TIME);
    }

    // Hovering does not select (the cards move under the pointer); a click picks one
    _onItemMotion() {
        return Clutter.EVENT_PROPAGATE;
    }

    vfunc_get_preferred_width(_forHeight) {
        return [0, Main.layoutManager.primaryMonitor.width];
    }

    vfunc_get_preferred_height(_forWidth) {
        return [0, Main.layoutManager.primaryMonitor.height];
    }

    // Center of the front card: the deck (it goes up and to the right) centered on the screen
    _center() {
        const depth = Math.min(DEPTH, this._items.length - 1);
        return {
            x: this.width / 2 - depth * STEP_X * this.width / 2,
            y: this.height / 2 + depth * STEP_Y * this.height / 2,
        };
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const inside = new Clutter.ActorBox({x1: 0, y1: 0, x2: box.get_width(), y2: box.get_height()});
        const {x, y} = this._center();
        for (const card of this._items)
            card.set_position(Math.round(x - card.width / 2), Math.round(y - card.height / 2));
        this._cards.allocate(inside);
        // The front window's title under it
        const front = this._items[this._front];
        const [, labelWidth] = this._label.get_preferred_width(-1);
        const width = Math.min(labelWidth, Math.round(box.get_width() * 0.6));
        const [, height] = this._label.get_preferred_height(width);
        const top = Math.min(Math.round(y + (front?.height ?? 0) / 2 + LABEL_GAP), box.get_height() - height - LABEL_GAP);
        const left = Math.round(x - width / 2);
        this._label.allocate(new Clutter.ActorBox({x1: left, y1: top, x2: left + width, y2: top + height}));
    }

    // Place in the deck: depth 0 in front
    _target(depth) {
        const hidden = depth > DEPTH;
        const step = Math.min(depth, DEPTH + 1);
        const scale = STEP_SCALE ** step;
        return {
            translation_x: step * STEP_X * this.width,
            translation_y: -step * STEP_Y * this.height,
            scale_x: scale,
            scale_y: scale,
            rotation_angle_y: TILT,
            opacity: hidden ? 0 : 255 - step * STEP_DIM,
        };
    }

    // Where the window really is (the deck's own coordinates), for flying in and out
    _home(card) {
        const frame = card.window.get_frame_rect();
        const monitor = Main.layoutManager.primaryMonitor;
        const [x, y] = [card.x + card.width / 2, card.y + card.height / 2];
        if (card.window.minimized)
            return {translation_x: 0, translation_y: 0, scale_x: 0.2, scale_y: 0.2, rotation_angle_y: 0, opacity: 0};
        const scale = frame.width / card.width;
        return {
            translation_x: frame.x - monitor.x + frame.width / 2 - x,
            translation_y: frame.y - monitor.y + frame.height / 2 - y,
            scale_x: scale,
            scale_y: scale,
            rotation_angle_y: 0,
            opacity: 255,
        };
    }

    _depth(index) {
        return mod(index - this._front, this._items.length);
    }

    // Front card on top, then each one behind
    _restack(except = null) {
        const order = this._items.map((card, i) => [card, this._depth(i)])
            .filter(([card]) => card !== except)
            .sort((a, b) => b[1] - a[1]);
        for (const [card] of order)
            this._cards.set_child_above_sibling(card, null);
    }

    _ease(card, params, duration, mode = Clutter.AnimationMode.EASE_OUT_QUINT, onComplete = null) {
        card._move++;
        const move = card._move;
        if (!St.Settings.get().enable_animations || duration === 0) {
            card.remove_all_transitions();
            card.set(params);
            onComplete?.();
            return;
        }
        card.ease({
            ...params,
            duration,
            mode,
            onComplete: () => {
                if (card._move === move)
                    onComplete?.();
            },
        });
    }

    _syncLabel() {
        const card = this._items[this._front];
        if (!card)
            return;
        this._labelIcon.child = card.app
            ? card.app.create_icon_texture(TITLE_ICON_SIZE)
            : new St.Icon({icon_name: 'application-x-executable', icon_size: TITLE_ICON_SIZE});
        this._labelText.text = card.window.get_title() ?? '';
        this.queue_relayout();
    }

    highlight(index, _justOutline) {
        const previous = this._front;
        const count = this._items.length;
        this._front = index;
        this._highlighted = index;
        for (const [i, card] of this._items.entries()) {
            if (i === index)
                card.add_style_pseudo_class('selected');
            else
                card.remove_style_pseudo_class('selected');
        }
        this._syncLabel();
        if (!this.opened || previous < 0 || previous >= count || count < 2 || previous === index) {
            this._layout(this.opened ? SHUFFLE_TIME : 0);
            return;
        }
        if (index === mod(previous + 1, count))
            this._shuffleForward(this._items[previous]);
        else if (index === mod(previous - 1, count))
            this._shuffleBackward(this._items[index]);
        else
            this._layout(SHUFFLE_TIME);
    }

    _layout(duration, except = null) {
        this._restack(except);
        for (const [i, card] of this._items.entries()) {
            if (card !== except)
                this._ease(card, this._target(this._depth(i)), duration);
        }
    }

    // The front card slides out to the side, then goes under the deck; the others come forward
    _shuffleForward(card) {
        this._layout(SHUFFLE_TIME, card);
        this._cards.set_child_above_sibling(card, null);
        const out = {...this._target(0), translation_x: -OUT_X * card.width, rotation_angle_y: 0};
        this._ease(card, out, OUT_TIME, Clutter.AnimationMode.EASE_OUT_QUAD, () => {
            this._cards.set_child_below_sibling(card, null);
            this._ease(card, this._target(this._items.length - 1), SHUFFLE_TIME - OUT_TIME,
                Clutter.AnimationMode.EASE_IN_OUT_QUAD);
        });
    }

    // The bottom card comes out to the side from under the deck, then onto it; the others go back
    _shuffleBackward(card) {
        this._layout(SHUFFLE_TIME, card);
        this._cards.set_child_below_sibling(card, null);
        const out = {...this._target(0), translation_x: -OUT_X * card.width, rotation_angle_y: 0};
        this._ease(card, out, OUT_TIME, Clutter.AnimationMode.EASE_OUT_QUAD, () => {
            this._cards.set_child_above_sibling(card, null);
            this._ease(card, this._target(0), SHUFFLE_TIME - OUT_TIME, Clutter.AnimationMode.EASE_OUT_QUINT);
        });
    }

    // Shown: the windows fly from their place into the deck
    open() {
        if (this.opened)
            return;
        this.opened = true;
        this._restack();
        for (const [i, card] of this._items.entries()) {
            card.remove_all_transitions();
            card.set(this._home(card));
            this._ease(card, this._target(this._depth(i)), OPEN_TIME);
        }
    }

    // A card or the title is moving
    get moving() {
        return this._label.get_transition('opacity') !== null ||
            this._items.some(card => card.get_transition('translation-x') || card.get_transition('scale-x'));
    }

    // Closing: back to their place (the chosen one in front)
    close() {
        this._restack();
        for (const card of this._items)
            this._ease(card, this._home(card), CLOSE_TIME, Clutter.AnimationMode.EASE_OUT_QUAD);
        this._label.ease({opacity: 0, duration: CLOSE_TIME / 2, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }
});

const WindowSwitcherPopup = GObject.registerClass(
class MaterialWindowSwitcherPopup extends AltTab.WindowSwitcherPopup {
    _init() {
        super._init();
        // GNOME built its list with small thumbnails: replace it with the deck
        this._switcherList.destroy();
        this._switcherList = new Deck(this._getWindowList());
        this._items = this._switcherList.icons;
        this.add_style_class_name('material-switcher-popup');
        // Behind the deck, the wallpaper of each monitor (GNOME's, already loaded), blurred once and
        // dimmed. Not a blur of what is behind (background mode): that one reads the screen as it
        // is drawn, and where only the moving cards are redrawn it blurred and dimmed its own
        // previous result again, leaving dark boxes where the cards went
        this._backdrop = new St.Widget({opacity: 0});
        this._wallpapers = Main.layoutManager.monitors.map((_monitor, monitorIndex) =>
            new Background.BackgroundManager({container: this._backdrop, monitorIndex}));
        this._backdrop.add_effect(blur());
        this.add_child(this._backdrop);
        this.connect('destroy', () => {
            this._wallpapers.forEach(wallpaper => wallpaper.destroy());
            this._wallpapers = [];
            this._backdrop = null;
        });
        this._backdrop.ease({opacity: 255, duration: BACKDROP_FADE_TIME, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        // While the cards move, the whole screen is redrawn: redrawing only around them (Mutter's
        // clipped redraws) misses the edges of a turned card's shadow, which stayed behind as trails.
        // A stage redraw does not touch the backdrop's blur (cached: the wallpaper does not change)
        const stage = global.stage;
        const fullRedraws = stage.connect('after-paint', () => {
            if (this._switcherList?.moving)
                stage.queue_redraw();
        });
        this.connect('destroy', () => stage.disconnect(fullRedraws));
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        this._backdrop.allocate(new Clutter.ActorBox({x1: 0, y1: 0, x2: box.get_width(), y2: box.get_height()}));
        const monitor = Main.layoutManager.primaryMonitor;
        this._switcherList.allocate(new Clutter.ActorBox({
            x1: monitor.x, y1: monitor.y, x2: monitor.x + monitor.width, y2: monitor.y + monitor.height,
        }));
    }

    _showImmediately() {
        const waiting = this._initialDelayTimeoutId !== 0;
        super._showImmediately();
        if (waiting)
            this._switcherList.open();
    }

    // The windows go back to their place while the blur fades
    fadeAndDestroy() {
        this._popModal();
        if (this.opacity === 0 || !this._switcherList.opened || !St.Settings.get().enable_animations) {
            this.destroy();
            return;
        }
        this._switcherList.close();
        this.ease({
            opacity: 0,
            duration: CLOSE_TIME,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => this.destroy(),
        });
    }

    // Alt+Tab is the "applications" shortcut in GNOME: here it goes from one window to the next
    _keyPressHandler(keysym, action) {
        if (action === Meta.KeyBindingAction.SWITCH_APPLICATIONS ||
            action === Meta.KeyBindingAction.SWITCH_GROUP)
            action = Meta.KeyBindingAction.SWITCH_WINDOWS;
        else if (action === Meta.KeyBindingAction.SWITCH_APPLICATIONS_BACKWARD ||
                 action === Meta.KeyBindingAction.SWITCH_GROUP_BACKWARD)
            action = Meta.KeyBindingAction.SWITCH_WINDOWS_BACKWARD;
        return super._keyPressHandler(keysym, action);
    }
});

export class MaterialSwitcher {
    constructor(settings) {
        this._settings = settings;
        this._active = false;
        settings.connectObject('changed::alttab-enabled', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const want = this._settings.get_boolean('alttab-enabled');
        if (want === this._active)
            return;
        this._active = want;
        for (const name of BINDINGS) {
            Main.wm.setCustomKeybindingHandler(name, Shell.ActionMode.NORMAL, want
                ? (_display, _window, _event, binding) => this._start(binding)
                : Main.wm._startSwitcher.bind(Main.wm));
        }
    }

    // Opens the switcher (also used by the tests, without a shortcut)
    show(backward = false, binding = 'switch-applications', mask = Clutter.ModifierType.MOD1_MASK) {
        if (Main.wm._workspaceSwitcherPopup)
            Main.wm._workspaceSwitcherPopup.destroy();
        const popup = new WindowSwitcherPopup();
        if (!popup.show(backward, binding, mask)) {
            popup.destroy();
            return null;
        }
        return popup;
    }

    _start(binding) {
        this.show(binding.is_reversed(), binding.get_name(), binding.get_mask());
    }

    // Drawn once ahead (warmup.js): the deck of a few of the windows, over a backdrop blurred as
    // its own at the screen's size, in the popup's style
    warmTargets() {
        if (!this._active)
            return [];
        return [actorTarget(() => {
            const monitor = Main.layoutManager.primaryMonitor;
            if (!monitor || Main.wm._workspaceSwitcherPopup || this._warming)
                return null;
            const windows = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, global.workspace_manager.get_active_workspace())
                .slice(0, DEPTH + 1);
            const popup = new St.Widget({style_class: 'switcher-popup material-switcher-popup', reactive: false,
                x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height});
            const backdrop = new St.Widget({width: monitor.width, height: monitor.height, style: 'background-color: black;'});
            backdrop.add_effect(blur());
            const deck = new Deck(windows);
            deck.set_size(monitor.width, monitor.height);
            popup.add_child(backdrop);
            popup.add_child(deck);
            Main.uiGroup.add_child(popup);
            this._warming = popup;
            return [popup];
        }, ([popup]) => {
            popup.destroy();
            this._warming = null;
        })];
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._warming?.destroy();
        this._warming = null;
        if (this._active) {
            for (const name of BINDINGS)
                Main.wm.setCustomKeybindingHandler(name, Shell.ActionMode.NORMAL, Main.wm._startSwitcher.bind(Main.wm));
        }
        this._active = false;
    }
}
