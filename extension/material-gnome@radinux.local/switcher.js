// Alt+Tab Material You : grandes miniatures des fenêtres (recadrées sur la fenêtre, sans ombre),
// icône et titre de l'appli. Reprend la logique de GNOME (clavier, souris, W pour fermer, espace
// de travail actif seulement selon org.gnome.shell.window-switcher) ; seul l'affichage change.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as SwitcherPopup from 'resource:///org/gnome/shell/ui/switcherPopup.js';

const PREVIEW_WIDTH = 240;
const PREVIEW_HEIGHT = 150;
const TITLE_ICON_SIZE = 20;

// Raccourcis repris : Alt+Tab (switch-applications chez GNOME) et la bascule entre fenêtres
const BINDINGS = [
    'switch-applications', 'switch-applications-backward',
    'switch-windows', 'switch-windows-backward',
];

// Miniature recadrée sur le cadre de la fenêtre (même méthode que les aperçus du dock)
function thumbnail(win) {
    const bin = new St.Widget({
        style_class: 'material-switcher-thumb',
        layout_manager: new Clutter.BinLayout(),
        width: PREVIEW_WIDTH,
        height: PREVIEW_HEIGHT,
    });
    const actor = win.get_compositor_private();
    const frame = win.get_frame_rect();
    const buffer = win.get_buffer_rect();
    if (!actor || frame.width <= 0 || frame.height <= 0)
        return bin;
    const scale = Math.min(PREVIEW_WIDTH / frame.width, PREVIEW_HEIGHT / frame.height, 1);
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
    bin.add_child(holder);
    return bin;
}

const WindowCard = GObject.registerClass(
class MaterialWindowCard extends St.BoxLayout {
    _init(win) {
        super._init({
            style_class: 'material-switcher-card',
            orientation: Clutter.Orientation.VERTICAL,
        });
        this.window = win;
        this.app = Shell.WindowTracker.get_default().get_window_app(win);

        const header = new St.BoxLayout({style_class: 'material-switcher-header', width: PREVIEW_WIDTH});
        const icon = this.app
            ? this.app.create_icon_texture(TITLE_ICON_SIZE)
            : new St.Icon({icon_name: 'application-x-executable', icon_size: TITLE_ICON_SIZE});
        icon.y_align = Clutter.ActorAlign.CENTER;
        this.label = new St.Label({
            text: win.get_title() ?? '',
            style_class: 'material-switcher-title',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        header.add_child(icon);
        header.add_child(this.label);

        this.add_child(header);
        this.add_child(thumbnail(win));
    }
});

const WindowList = GObject.registerClass(
class MaterialWindowList extends SwitcherPopup.SwitcherList {
    _init(windows, settings) {
        super._init(false);
        this.add_style_class_name('material-switcher');
        this.icons = [];
        for (const win of windows) {
            const card = new WindowCard(win);
            this.addItem(card, card.label);
            this.icons.push(card);
            win.connectObject('unmanaged', w => this._removeWindow(w), this);
        }
        this.connect('destroy', () => this.icons.forEach(card => card.window.disconnectObject(this)));

        // Rayon et marge des réglages ; les cartes gardent des coins concentriques
        const radius = settings.get_int('alttab-radius');
        const padding = settings.get_int('alttab-padding');
        this.set_style(`border-radius: ${radius}px; padding: ${padding}px;`);
        const inner = Math.max(radius - padding, 4);
        for (const box of this._items)
            box.set_style(`border-radius: ${inner}px;`);
    }

    _removeWindow(win) {
        const index = this.icons.findIndex(card => card.window === win);
        if (index === -1)
            return;
        this.icons.splice(index, 1);
        this.removeItem(index);
    }
});

const WindowSwitcherPopup = GObject.registerClass(
class MaterialWindowSwitcherPopup extends AltTab.WindowSwitcherPopup {
    _init(settings) {
        super._init();
        // GNOME a construit sa liste à petites vignettes : on la remplace par la nôtre
        this._switcherList.destroy();
        this._switcherList = new WindowList(this._getWindowList(), settings);
        this._items = this._switcherList.icons;
    }

    // Alt+Tab est le raccourci « applications » chez GNOME : ici il passe d'une fenêtre à l'autre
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

    // Ouvre le sélecteur (utilisé aussi par les tests, sans raccourci)
    show(backward = false, binding = 'switch-applications', mask = Clutter.ModifierType.MOD1_MASK) {
        if (Main.wm._workspaceSwitcherPopup)
            Main.wm._workspaceSwitcherPopup.destroy();
        const popup = new WindowSwitcherPopup(this._settings);
        if (!popup.show(backward, binding, mask)) {
            popup.destroy();
            return null;
        }
        return popup;
    }

    _start(binding) {
        this.show(binding.is_reversed(), binding.get_name(), binding.get_mask());
    }

    destroy() {
        this._settings.disconnectObject(this);
        if (this._active) {
            for (const name of BINDINGS)
                Main.wm.setCustomKeybindingHandler(name, Shell.ActionMode.NORMAL, Main.wm._startSwitcher.bind(Main.wm));
        }
        this._active = false;
    }
}
