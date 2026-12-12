// Réglages de Material GNOME (dock et barre du haut), dans l'appli Extensions.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const AUTOHIDE = [
    ['never', 'Jamais', 'Les fenêtres maximisées s’arrêtent au-dessus du dock'],
    ['intellihide', 'Quand une fenêtre le chevauche', 'Il revient en amenant le pointeur en bas de l’écran'],
    ['always', 'Toujours', 'Il apparaît en amenant le pointeur en bas de l’écran'],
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

// Groupe dont les rangées ne sont actives que si `key` est vraie (dock ou Alt+Tab activés)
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
        const page = new Adw.PreferencesPage({title: 'Dock', icon_name: 'view-app-grid-symbolic'});

        const main = group(page, null, 'Dock flottant en bas de l’écran, façon étagère ChromeOS', settings);
        main.add(switchRow(settings, 'dock-enabled', 'Afficher le dock'));

        const behaviour = group(page, 'Comportement', null, settings, 'dock-enabled');
        const autohide = new Adw.ComboRow({
            title: 'Masquage automatique',
            model: Gtk.StringList.new(AUTOHIDE.map(([, label]) => label)),
        });
        const syncAutohide = () => {
            const index = AUTOHIDE.findIndex(([value]) => value === settings.get_string('dock-autohide'));
            if (index >= 0 && autohide.selected !== index)
                autohide.selected = index;
            autohide.subtitle = AUTOHIDE[Math.max(index, 0)][2];
        };
        autohide.connect('notify::selected', () => {
            const [value] = AUTOHIDE[autohide.selected] ?? AUTOHIDE[0];
            if (settings.get_string('dock-autohide') !== value)
                settings.set_string('dock-autohide', value);
        });
        settings.connect('changed::dock-autohide', syncAutohide);
        syncAutohide();
        behaviour.add(autohide);
        behaviour.add(switchRow(settings, 'dock-show-in-overview', 'Visible dans la vue d’ensemble'));
        behaviour.add(switchRow(settings, 'dock-show-running', 'Applis ouvertes non épinglées',
            'Les afficher après les favoris'));
        behaviour.add(switchRow(settings, 'dock-quick-settings', 'Réglages rapides dans le dock',
            'À droite du dock, comme sur ChromeOS ; l’indicateur des bureaux prend leur place en haut'));

        const look = group(page, 'Apparence', null, settings, 'dock-enabled');
        look.add(spinRow(settings, 'dock-icon-size', 'Taille des icônes', 'En pixels', 24, 96, 4));
        look.add(spinRow(settings, 'dock-icon-padding', 'Marge des icônes',
            'En pixels, autour de chaque icône (zone de survol)', 0, 16, 1));
        look.add(spinRow(settings, 'dock-padding', 'Marge intérieure du dock',
            'En pixels, entre le bord du dock et les icônes', 0, 24, 1));
        look.add(spinRow(settings, 'dock-radius', 'Rayon des coins', 'En pixels ; 60 = pilule', 0, 60, 2));

        const use = group(page, 'Survol et clic', null, settings, 'dock-enabled');
        use.add(switchRow(settings, 'dock-previews', 'Aperçus des fenêtres au survol'));
        const delay = spinRow(settings, 'dock-preview-delay', 'Délai avant les aperçus',
            'En millisecondes', 0, 2000, 50);
        settings.bind('dock-previews', delay, 'sensitive', Gio.SettingsBindFlags.GET);
        use.add(delay);
        use.add(switchRow(settings, 'dock-click-minimize', 'Réduire l’appli active au clic',
            'Sinon le clic la laisse au premier plan'));
        return page;
    }

    // ----- Barre du haut -----
    _panelPage(settings) {
        const page = new Adw.PreferencesPage({title: 'Barre du haut', icon_name: 'focus-top-bar-symbolic'});
        const g = group(page, null, 'Îlots flottants Material You en haut de l’écran', settings);
        g.add(switchRow(settings, 'panel-attach-maximized', 'Coller la barre au bord',
            'Quand une fenêtre est maximisée, les îlots fusionnent en une barre pleine largeur'));
        return page;
    }

    // ----- Alt+Tab -----
    _altTabPage(settings) {
        const page = new Adw.PreferencesPage({title: 'Alt+Tab', icon_name: 'focus-windows-symbolic'});
        const main = group(page, null, 'Sélecteur de fenêtres à grandes miniatures (Alt+Tab, Super+Tab)', settings);
        main.add(switchRow(settings, 'alttab-enabled', 'Aperçus des fenêtres',
            'Sinon, le sélecteur d’applications de GNOME'));
        const look = group(page, 'Apparence', null, settings, 'alttab-enabled');
        look.add(spinRow(settings, 'alttab-radius', 'Rayon des coins', 'En pixels', 0, 48, 2));
        look.add(spinRow(settings, 'alttab-padding', 'Marge intérieure', 'En pixels', 0, 32, 1));
        return page;
    }
}
