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

export default class MaterialGnomePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(640, 720);

        const page = new Adw.PreferencesPage({title: 'Material GNOME', icon_name: 'preferences-desktop-appearance-symbolic'});
        window.add(page);

        // Dock
        const dockGroup = new Adw.PreferencesGroup({
            title: 'Dock',
            description: 'Dock flottant en bas de l’écran, façon étagère ChromeOS',
        });
        page.add(dockGroup);
        dockGroup.add(switchRow(settings, 'dock-enabled', 'Afficher le dock'));

        const dockRows = [];
        dockRows.push(spinRow(settings, 'dock-icon-size', 'Taille des icônes', 'En pixels', 24, 96, 4));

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
        dockRows.push(autohide);

        dockRows.push(switchRow(settings, 'dock-show-in-overview', 'Visible dans la vue d’ensemble'));
        dockRows.push(switchRow(settings, 'dock-quick-settings', 'Réglages rapides dans le dock',
            'À droite du dock, comme sur ChromeOS ; l’indicateur des bureaux prend leur place en haut'));
        dockRows.push(switchRow(settings, 'dock-show-running', 'Applis ouvertes non épinglées',
            'Les afficher après les favoris'));
        dockRows.push(spinRow(settings, 'dock-radius', 'Rayon des coins', 'En pixels ; 60 = pilule', 0, 60, 2));
        dockRows.push(spinRow(settings, 'dock-padding', 'Marge intérieure', 'En pixels, autour des icônes', 0, 24, 1));
        for (const row of dockRows) {
            settings.bind('dock-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);
            dockGroup.add(row);
        }

        // Survol et clic
        const useGroup = new Adw.PreferencesGroup({title: 'Survol et clic'});
        page.add(useGroup);
        const previews = switchRow(settings, 'dock-previews', 'Aperçus des fenêtres au survol');
        const delay = spinRow(settings, 'dock-preview-delay', 'Délai avant les aperçus',
            'En millisecondes', 0, 2000, 50);
        settings.bind('dock-previews', delay, 'sensitive', Gio.SettingsBindFlags.GET);
        const minimize = switchRow(settings, 'dock-click-minimize', 'Réduire l’appli active au clic',
            'Sinon le clic la laisse au premier plan');
        for (const row of [previews, delay, minimize])
            useGroup.add(row);
        settings.bind('dock-enabled', useGroup, 'sensitive', Gio.SettingsBindFlags.GET);

        // Alt+Tab
        const altTabGroup = new Adw.PreferencesGroup({
            title: 'Alt+Tab',
            description: 'Sélecteur de fenêtres à grandes miniatures (Alt+Tab, Super+Tab)',
        });
        page.add(altTabGroup);
        altTabGroup.add(switchRow(settings, 'alttab-enabled', 'Aperçus des fenêtres',
            'Sinon, le sélecteur d’applications de GNOME'));
        for (const row of [
            spinRow(settings, 'alttab-radius', 'Rayon des coins', 'En pixels', 0, 48, 2),
            spinRow(settings, 'alttab-padding', 'Marge intérieure', 'En pixels', 0, 32, 1),
        ]) {
            settings.bind('alttab-enabled', row, 'sensitive', Gio.SettingsBindFlags.GET);
            altTabGroup.add(row);
        }

        // Barre du haut
        const panelGroup = new Adw.PreferencesGroup({title: 'Barre du haut'});
        page.add(panelGroup);
        panelGroup.add(switchRow(settings, 'panel-attach-maximized', 'Coller la barre au bord',
            'Quand une fenêtre est maximisée, les îlots fusionnent en une barre pleine largeur'));
    }
}
