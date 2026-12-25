// Material GNOME on the login screen. GDM runs GNOME Shell in its "gdm" session mode as the gdm user:
// install.sh copies this extension to /usr/share/gnome-shell/extensions and enables it for GDM
// (/etc/dconf/db/gdm.d). It loads the stylesheet that material-you-gnome writes to THEME_DIR (owned by
// the user who installed Material GNOME, so the colors follow the wallpaper without root).
//
// And a login screen of its own, as a Material You tablet's: a big clock (hours over minutes, the
// date under them) beside a card that holds the accounts, then the password. Side by side when the
// screen is wide enough, the clock above the card otherwise. GNOME's dialog keeps its own layout
// (the card is its prompt or its account list, styled by the theme): the card is only shifted
// (translation), the clock placed next to it. The bar's date pill goes, the clock says it.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {formatDateWithCFormatString} from 'resource:///org/gnome/shell/misc/dateUtils.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const THEME_DIR = '/usr/local/share/material-gnome/gdm';
const GAP = 72;         // px between the clock and the card (side by side), 40 when stacked
const STACK_GAP = 40;
const MARGIN = 64;      // px kept free on each side of the two, else they stack

class LoginClock {
    constructor() {
        this.actor = new St.BoxLayout({
            style_class: 'material-login-clock',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: false,
        });
        this._hours = new St.Label({style_class: 'material-login-clock-hours'});
        this._minutes = new St.Label({style_class: 'material-login-clock-minutes'});
        this._date = new St.Label({style_class: 'material-login-clock-date'});
        for (const label of [this._hours, this._minutes, this._date])
            this.actor.add_child(label);

        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._interface.connectObject('changed::clock-format', () => this._update(), this);
        this._wallClock = new GnomeDesktop.WallClock({time_only: true});
        this._wallClock.connectObject('notify::clock', () => this._update(), this);
        this._update();
        // Its group can go first (GDM leaving): then only the clock's sources are let go
        this.actor.connect('destroy', () => this.destroy());
    }

    _update() {
        const now = GLib.DateTime.new_now_local();
        const twelve = this._interface.get_string('clock-format') === '12h';
        this._hours.text = now.format(twelve ? '%l' : '%H').trim();
        this._minutes.text = now.format('%M');
        const date = formatDateWithCFormatString(new Date(), '%A %-d %B');
        this._date.text = date.charAt(0).toLocaleUpperCase() + date.slice(1);
    }

    destroy() {
        if (this._gone)
            return;
        this._gone = true;
        this._wallClock.disconnectObject(this);
        this._wallClock.run_dispose();
        this._interface.disconnectObject(this);
        this.actor.destroy();
    }
}

export default class MaterialGnomeGdm extends Extension {
    enable() {
        const dir = GLib.getenv('MATERIAL_GNOME_GDM_DIR') ?? THEME_DIR;
        const css = GLib.build_filenamev([dir, 'gnome-shell.css']);
        if (!GLib.file_test(css, GLib.FileTest.EXISTS)) {
            console.warn(`Material GNOME: ${css} not found, keeping the default theme`);
            return;
        }
        Main.setThemeStylesheet(css);
        Main.loadTheme();
        this._loaded = true;

        // The dialog may not be there yet: made by the screen shield when GDM shows it
        const shield = Main.screenShield;
        if (shield?._dialog)
            this._dress(shield._dialog);
        else
            shield?._lockDialogGroup?.connectObject('child-added', () => shield._dialog && this._dress(shield._dialog), this);
    }

    disable() {
        Main.screenShield?._lockDialogGroup?.disconnectObject(this);
        this._undress();
        if (!this._loaded)
            return;
        Main.setThemeStylesheet(null);
        Main.loadTheme();
        this._loaded = false;
    }

    _dress(dialog) {
        if (this._dialog || !dialog._authPrompt || !dialog._userSelectionBox)
            return;
        Main.screenShield?._lockDialogGroup?.disconnectObject(this);
        this._dialog = dialog;
        this._clock = new LoginClock();
        // In the stage's top group, which places each child where it is put (the dialog's own group
        // does not lay out what it does not know); it takes no input, clicks go through
        Main.uiGroup.add_child(this._clock.actor);
        dialog.add_style_class_name('material-login');

        this._cards = [dialog._authPrompt, dialog._userSelectionBox];
        const queue = () => this._queueLayout();
        for (const actor of [dialog, ...this._cards, this._clock.actor])
            actor.connectObject('notify::allocation', queue, 'notify::visible', queue, this);
        dialog.connectObject('destroy', () => this._undress(), this);

        const date = Main.panel.statusArea.dateMenu?.container;
        if (date?.visible) {
            this._date = date;
            date.hide();
        }
        this._queueLayout();
    }

    _undress() {
        if (this._laterId)
            global.compositor.get_laters().remove(this._laterId);
        this._laterId = 0;
        const dialog = this._dialog;
        this._dialog = null;
        if (dialog) {
            dialog.disconnectObject(this);
            for (const card of this._cards) {
                card.disconnectObject(this);
                card.translation_x = card.translation_y = 0;
            }
            dialog.remove_style_class_name('material-login');
        }
        this._cards = [];
        this._clock?.destroy();
        this._clock = null;
        this._date?.show();
        this._date = null;
    }

    _queueLayout() {
        if (this._laterId || !this._dialog)
            return;
        this._laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laterId = 0;
            this._layout();
            return GLib.SOURCE_REMOVE;
        });
    }

    // The clock beside the card (or above it), the two centered together
    _layout() {
        const dialog = this._dialog;
        const clock = this._clock?.actor;
        if (!dialog || !clock)
            return;
        const card = this._cards.find(c => c.visible);
        for (const other of this._cards) {
            if (other !== card)
                other.translation_x = other.translation_y = 0;
        }
        const [, clockWidth] = clock.get_preferred_width(-1);
        const [, clockHeight] = clock.get_preferred_height(clockWidth);
        const [dx, dy] = dialog.get_transformed_position();
        const width = dialog.width, height = dialog.height;
        const top = Main.layoutManager.panelBox.height;
        if (!card) {
            clock.set_position(Math.round(dx + (width - clockWidth) / 2), Math.round(dy + (height - clockHeight) / 2));
            return;
        }
        const box = card.get_allocation_box();
        const cardWidth = box.x2 - box.x1, cardHeight = box.y2 - box.y1;
        const side = clockWidth + GAP + cardWidth + 2 * MARGIN <= width;
        // Side by side its lines start together (left); above the card they are centered
        for (const label of clock.get_children())
            label.x_align = side ? Clutter.ActorAlign.START : Clutter.ActorAlign.CENTER;
        if (side) {
            const left = (width - clockWidth - GAP - cardWidth) / 2;
            card.translation_x = Math.round(left + clockWidth + GAP - box.x1);
            card.translation_y = 0;
            const middle = box.y1 + cardHeight / 2;
            clock.set_position(Math.round(dx + left),
                Math.round(dy + Math.max(top, middle - clockHeight / 2)));
        } else {
            const start = Math.max(top, (height - clockHeight - STACK_GAP - cardHeight) / 2);
            card.translation_x = 0;
            card.translation_y = Math.round(Math.max(start + clockHeight + STACK_GAP - box.y1, 0));
            clock.set_position(Math.round(dx + (width - clockWidth) / 2), Math.round(dy + start));
        }
    }
}
