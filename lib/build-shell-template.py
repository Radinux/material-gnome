#!/usr/bin/env python3
"""Construit les modèles matugen du shell, clair et sombre, à partir des thèmes par défaut de GNOME
installés : gnome-shell-dark.css (couleurs sombres de matugen) et gnome-shell-light.css (couleurs claires ;
la vue d'ensemble reste sombre comme chez GNOME). L'argument est le chemin du modèle sans variante
(…/gnome-shell.css) : les deux modèles sont écrits à côté, en -dark.css et -light.css.
Plus -bms.css : nos règles qui remplacent celles de Blur my Shell, claires et sombres (classe
material-light / material-dark sur #uiGroup, mise par l'extension). St fait passer
les feuilles des extensions avant celle du thème (un !important d'extension bat tout !important du
thème) : l'extension Material GNOME charge celles-ci comme feuille d'extension, où la plus précise gagne."""
import re, subprocess, sys
dst = sys.argv[1]

def extract(variant):
    return subprocess.run(["gresource", "extract", "/usr/share/gnome-shell/gnome-shell-theme.gresource",
                           "/org/gnome/shell/theme/gnome-shell-%s.css" % variant],
                          capture_output=True, text=True, check=True).stdout

def color(role, variant):
    return "{{colors.%s.%s.hex}}" % (role, variant)

# Couleurs du thème de GNOME → rôles Material You : (rôle, variante de couleurs)
MAPPINGS = {
    "dark": {
        "#ffffff": "on_surface", "#fafafb": "on_surface",
        "#222226": "surface", "#2e2e33": "surface_container", "#36363a": "surface_container_high",
        "#38383b": "surface_container_high", "#47474c": "surface_container_highest", "#424247": "surface_container_highest",
        "#4a4a4f": "surface_container_highest", "#333333": "surface_container_highest",
        "#56565c": "outline_variant", "#4d4d4d": "outline_variant",
        "#b2b2b4": "on_surface_variant", "#9b9b9d": "on_surface_variant", "#c01c28": "error",
    },
    # Clair : fond et texte inversés ; #ffffff reste (texte blanc de la vue d'ensemble sombre) ;
    # les gris foncés de la vue d'ensemble (dash, recherche, dossiers) prennent les couleurs sombres
    "light": {
        "#fafafb": "surface_container", "#222226": "on_surface",
        "#ececf0": "surface_container_highest", "#e0e0e1": "surface_container_highest",
        "#e1e1e7": "surface_container_highest", "#e9e9ea": "surface_container_high",
        "#cacad4": "outline_variant", "#6b6b6e": "on_surface_variant", "#78787b": "on_surface_variant",
        "#c01c28": "error",
        "#2e2e33": ("surface_container", "dark"), "#38383b": ("surface_container_high", "dark"),
        "#303030": ("surface_container_high", "dark"), "#4d4d4d": ("outline_variant", "dark"),
    },
}

EXTRA = """
/* ===== Barre du haut Material 3 ===== */

/* Îlots flottants : la barre est transparente, chaque boîte devient une pilule */
#panel {
  margin: 6px 8px 0 8px;
  height: 2.9em;
  border-radius: 999px;
  background-color: transparent;
}
#panel #panelLeft, #panel #panelCenter, #panel #panelRight {
  background-color: @SC@;
  /* dégradé d'une seule couleur : force St à dessiner l'arrondi exact (sinon bouts pas tout à fait ronds) */
  background-gradient-direction: vertical;
  background-gradient-start: @SC@;
  background-gradient-end: @SC@;
  border-radius: 999px;  /* ramené par St à la moitié de la hauteur réelle */
  padding: 0 3px;
  transition-duration: 250ms;
}

/* Fenêtre maximisée (extension Material GNOME) : les îlots fusionnent en une barre collée au bord */
#panel.material-attached {
  margin: 0;
  border-radius: 0;
  background-color: @SC@;
}
#panel.material-attached #panelLeft, #panel.material-attached #panelCenter, #panel.material-attached #panelRight {
  background-color: transparent;
  background-gradient-direction: none;
}

/* Écran de verrouillage et de connexion : pas d'îlots */
#panel.unlock-screen, #panel.login-screen,
#panel.unlock-screen #panelLeft, #panel.unlock-screen #panelCenter, #panel.unlock-screen #panelRight,
#panel.login-screen #panelLeft, #panel.login-screen #panelCenter, #panel.login-screen #panelRight {
  background-color: transparent;
  background-gradient-direction: none;
}

/* Boutons de la barre moins rembourrés sur les côtés (GNOME : 12 px) */
#panel .panel-button {
  -natural-hpadding: 8px;
  -minimum-hpadding: 4px;
}
/* Status Tray (icônes épinglées) : garder ses 2 px, que la règle au-dessus, plus spécifique
   que sa feuille de style, écraserait (icônes trop espacées) */
#panel .panel-button.status-tray-button {
  -natural-hpadding: 2px;
  -minimum-hpadding: 2px;
}

/* Calques d'état M3 : survol 8 %, appui 12 %, menu ouvert en secondary_container */
#panel .panel-button:hover, #panel .panel-button:focus {
  box-shadow: inset 0 0 0 100px st-transparentize(@OS@, 0.92);
}
#panel .panel-button:active {
  box-shadow: inset 0 0 0 100px st-transparentize(@OS@, 0.88);
}
#panel .panel-button:checked {
  background-color: @SEC@;
  color: @OSEC@;
  box-shadow: none;
}
#panel .panel-button:checked:hover {
  box-shadow: inset 0 0 0 100px st-transparentize(@OSEC@, 0.92);
}

/* Horloge en chip primary_container.
   GNOME dessine la pilule sur le libellé .clock (le fond du bouton est forcé à none),
   donc la chip va sur .clock et le bouton perd sa marge pour coller la chip au bord de l'îlot. */
#panel .panel-button.clock-display {
  -natural-hpadding: 0;
  -minimum-hpadding: 0;
}
#panel .panel-button.clock-display .clock {
  background-color: @PC@;
  color: @OPC@;
  box-shadow: none;
  margin: 4px 1px;
  border-radius: 999px;
}
#panel .panel-button.clock-display:hover .clock, #panel .panel-button.clock-display:focus .clock {
  box-shadow: inset 0 0 0 100px st-transparentize(@OPC@, 0.92);
}
#panel .panel-button.clock-display:checked .clock, #panel .panel-button.clock-display:active .clock,
#panel .panel-button.clock-display:active .clock:hover, #panel .panel-button.clock-display:checked .clock:hover {
  box-shadow: inset 0 0 0 100px st-transparentize(@OPC@, 0.88);
}

/* Autres boutons de l'îlot central (météo…) en chips secondary_container,
   avec le même retrait de 4 px que l'heure : les deux bouts de l'îlot sont symétriques.
   (Le fond du bouton de l'horloge est forcé à none par GNOME, il n'est donc pas touché.) */
#panel #panelCenter .panel-button {
  background-color: @SEC@;
  color: @OSEC@;
  margin: 4px 1px 4px 4px;
  border-radius: 999px;
  -natural-hpadding: 8px;
  -minimum-hpadding: 6px;
}
#panel #panelCenter .panel-button:hover, #panel #panelCenter .panel-button:focus {
  box-shadow: inset 0 0 0 100px st-transparentize(@OSEC@, 0.92);
}
#panel #panelCenter .panel-button:active, #panel #panelCenter .panel-button:checked {
  background-color: @SEC@;
  color: @OSEC@;
  box-shadow: inset 0 0 0 100px st-transparentize(@OSEC@, 0.88);
}

/* L'horloge garde sa propre chip (sur .clock) : pas de marge ni de padding sur son bouton */
#panel #panelCenter .panel-button.clock-display {
  margin: 0;
  -natural-hpadding: 0;
  -minimum-hpadding: 0;
}

/* Îlot de gauche harmonisé : boutons en chips secondary_container (retrait 4 px),
   sauf ArcMenu (son icône ronde sert de chip) et Activités (points d'espaces). */
#panel #panelLeft .panel-button {
  background-color: @SEC@;
  color: @OSEC@;
  margin: 4px 1px 4px 4px;
  border-radius: 999px;
  -natural-hpadding: 8px;
  -minimum-hpadding: 6px;
}
#panel #panelLeft .panel-button:hover, #panel #panelLeft .panel-button:focus {
  box-shadow: inset 0 0 0 100px st-transparentize(@OSEC@, 0.92);
}
#panel #panelLeft .panel-button:active, #panel #panelLeft .panel-button:checked {
  background-color: @SEC@;
  color: @OSEC@;
  box-shadow: inset 0 0 0 100px st-transparentize(@OSEC@, 0.88);
}
/* ArcMenu : icône ronde à 4 px du bord, comme en haut et en bas */
#panel #panelLeft .panel-button.arcmenu-panel-menu {
  background-color: transparent;
  color: @OS@;
  margin: 0;
  border-width: 0;
  -natural-hpadding: 1px;
  -minimum-hpadding: 1px;
}
#panel #panelLeft .panel-button.arcmenu-panel-menu:checked {
  background-color: @SEC@;
}
/* Activités (si affiché) : reste transparent avec ses points */
#panel #panelLeft .panel-button#panelActivities {
  background-color: transparent;
  color: @OS@;
  margin: 0;
}
#panel #panelLeft .panel-button#panelActivities:checked {
  background-color: @SEC@;
}

/* Points d'espaces de travail : actif en primary (pilule allongée), autres en points tonaux */
#panel .panel-button#panelActivities .workspace-dot,
#panel:overview .panel-button#panelActivities .workspace-dot {
  background-color: @OSV@;
}
#panel .panel-button#panelActivities .workspace-dot.material-active,
#panel:overview .panel-button#panelActivities .workspace-dot.material-active {
  background-color: @P@;
}
#panel .panel-button#panelActivities:checked .workspace-dot.material-active {
  background-color: @OSEC@;
}

/* ===== Menus et OSD Material You (même famille que les réglages rapides) =====
   Menus : surface surface_container (teinte translucide sur le flou de Blur my Shell), coins à
   20 px comme le rayon des menus de Blur my Shell, éléments arrondis avec calques d'état M3,
   sous-menus en surface_container_highest. Placé avant les autres blocs : réglages rapides et menu
   de l'horloge, plus précis, gardent leur propre style. */
.popup-menu-content {
  padding: 8px;
  background-color: @SC@;
  border-radius: 20px;
  border-color: st-transparentize(@OS@, 0.94);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}
.bms-popup-surface-dark .popup-menu-content,
.bms-popup-surface-light .popup-menu-content,
.bms-popup-surface-transparent .popup-menu-content,
.bms-popup-background-dark .popup-menu-content,
.bms-popup-background-light .popup-menu-content {
  background-color: st-transparentize(@SC@, 0.4) !important;
  border-color: st-transparentize(@OS@, 0.94);
}
.popup-menu { color: @OS@; }
.popup-menu-item {
  padding: 10px 12px;
  border-radius: 12px;
  color: @OS@;
  transition-duration: 120ms;
}
.popup-menu-item:hover, .popup-menu-item:selected, .popup-menu-item:focus {
  background-color: st-transparentize(@OS@, 0.92);
  color: @OS@;
}
.popup-menu-item:active, .popup-menu-item:active:hover, .popup-menu-item:active:focus {
  background-color: st-transparentize(@OS@, 0.88);
}
/* Élément dont le sous-menu est ouvert : en-tête tonal, collé au sous-menu */
.popup-menu-item:checked, .popup-menu-item:checked:hover {
  background-color: @SEC@;
  color: @OSEC@;
}
.popup-menu-item:insensitive { color: st-transparentize(@OS@, 0.62); }
.popup-menu-ornament, .popup-menu-item .popup-menu-ornament { color: @P@; }
.popup-inactive-menu-item { color: @OS@; }
.popup-inactive-menu-item:insensitive { color: @OSV@; }
.popup-separator-menu-item .popup-separator-menu-item-separator {
  background-color: st-transparentize(@OS@, 0.88);
}
.popup-sub-menu {
  background-color: st-transparentize(@SCH@, 0.1);
  border-radius: 0 0 12px 12px;
}
.bms-popup-surface-dark .popup-sub-menu > StBoxLayout,
.bms-popup-surface-light .popup-sub-menu > StBoxLayout,
.bms-popup-surface-transparent .popup-sub-menu > StBoxLayout,
.bms-popup-background-dark .popup-sub-menu > StBoxLayout,
.bms-popup-background-light .popup-sub-menu > StBoxLayout {
  background-color: st-transparentize(@SCH@, 0.1) !important;
  border-radius: 0 0 12px 12px;
}
.popup-sub-menu .popup-menu-item:hover, .popup-sub-menu .popup-menu-item:selected,
.popup-sub-menu .popup-menu-item:focus {
  background-color: st-transparentize(@OS@, 0.92);
}
.popup-sub-menu .popup-menu-item:active { background-color: st-transparentize(@OS@, 0.88); }

/* OSD (volume, luminosité…) et sélecteur d'espaces de travail : pilule surface_container_high,
   jauge épaisse primary sur secondary_container. Avec Blur my Shell, teinte translucide ; son rayon
   imposé de 18 px (2 classes) est battu en ajoutant le type de l'acteur. */
.osd-window, .workspace-switcher, .resize-popup {
  background-color: @SCHG@;
  color: @OS@;
  border-color: st-transparentize(@OS@, 0.94);
  border-radius: 999px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}
.bms-popup-surface-dark StBoxLayout.osd-window,
.bms-popup-surface-light StBoxLayout.osd-window,
.bms-popup-surface-transparent StBoxLayout.osd-window,
.bms-popup-background-dark StBoxLayout.osd-window,
.bms-popup-background-light StBoxLayout.osd-window,
.bms-popup-surface-dark StBoxLayout.workspace-switcher,
.bms-popup-surface-light StBoxLayout.workspace-switcher,
.bms-popup-surface-transparent StBoxLayout.workspace-switcher,
.bms-popup-background-dark StBoxLayout.workspace-switcher,
.bms-popup-background-light StBoxLayout.workspace-switcher {
  background-color: st-transparentize(@SCHG@, 0.35) !important;
  border-radius: 999px;
}
.osd-window { padding: 14px 22px; }
.osd-window StIcon { color: @OS@; icon-size: 28px; }
.osd-window StLabel { font-weight: 600; }
.osd-window .level, .bms-popup-surface-dark .osd-window .level, .bms-popup-surface-light .osd-window .level, .bms-popup-surface-transparent .osd-window .level, .bms-popup-background-dark .osd-window .level, .bms-popup-background-light .osd-window .level {
  -barlevel-height: 10px;
  -barlevel-background-color: st-transparentize(@SEC@, 0.1);
  -barlevel-active-background-color: @P@;
  -barlevel-overdrive-color: @ERR@;
  -barlevel-overdrive-separator-width: 3px;
}
.ws-switcher-indicator { background-color: st-transparentize(@OS@, 0.6); }
.ws-switcher-indicator:active { background-color: @P@; }

/* ===== Menu de l'horloge plus compact ===== */
/* Colonne des notifications moins large */
.message-list {
  width: 22em;
}
/* Jours du calendrier façon sélecteur de date M3 (plus petits) */
.calendar .calendar-day {
  height: 2.35em;
  width: 2.35em;
  margin: 1px;
}
.calendar .calendar-day-heading {
  /* pas de taille fixe sur un St.Label (le texte se colle en haut à gauche) :
     la colonne prend la largeur des jours, le padding donne la hauteur */
  margin: 1px;
  padding: 0.55em 0;
  text-align: center;
}
/* Texte du calendrier façon sélecteur de date M3 */
/* En-tête : petit libellé + grand titre bien contrasté */
.datemenu-today-button .day-label {
  color: @OSV@;
  font-weight: normal;
  font-size: 0.95em;
}
.datemenu-today-button .date-label {
  color: @OS@;
  font-weight: 800;
  font-size: 1.6em;
}
/* Jours de la semaine : simple texte, sans cases (GNOME les marque insensibles, d'où :insensitive) */
.calendar .calendar-day-heading, .calendar .calendar-day-heading:insensitive {
  background-color: transparent;
  color: @OSV@;
  font-weight: normal;
  box-shadow: none;
}
/* Jours : texte normal sans fond, calque d'état au survol, aujourd'hui en primary */
.calendar .calendar-day {
  background-color: transparent;
  color: @OS@;
  font-weight: normal;
}
.calendar .calendar-day:hover, .calendar .calendar-day:focus {
  background-color: st-transparentize(@OS@, 0.92);
}
.calendar .calendar-day:active, .calendar .calendar-day:selected {
  background-color: st-transparentize(@OS@, 0.88);
}
.calendar .calendar-day.calendar-weekend {
  color: @OSV@;
}
.calendar .calendar-day.calendar-other-month {
  color: st-transparentize(@OSV@, 0.55);
}
.calendar .calendar-day.calendar-today, .calendar .calendar-day.calendar-today:hover {
  background-color: @P@;
  color: @OP@ !important;
  font-weight: bold;
}

/* Texte du calendrier un peu plus gros (les cases en em suivent) */
.calendar .calendar-day, .calendar .calendar-day-heading {
  font-size: 1.06em;
}
.calendar .calendar-month-label {
  font-size: 1.05em;
}

/* Cartes Aujourd'hui / Horloges / Météo plus serrées et arrondies M3 */
.events-button, .world-clocks-button, .weather-button {
  padding: 0.6em 0.75em;
  margin: 2px 4px;
}
.datemenu-calendar-column {
  spacing: 4px;
}

/* ===== Menu de l'horloge et notifications Material You (même famille que les réglages rapides) =====
   Surface surface_container (teinte translucide sur le flou de Blur my Shell), cartes et
   notifications en surface_container_highest arrondies, bouton Effacer tonal, bannières assorties.
   Coins du menu à 20 px : rayon des menus dans Blur my Shell, pour que flou et fond coïncident. */
.datemenu-popover {
  border-radius: 20px;
  background-color: @SC@;
}
.bms-popup-surface-dark .popup-menu-content.datemenu-popover,
.bms-popup-surface-light .popup-menu-content.datemenu-popover,
.bms-popup-surface-transparent .popup-menu-content.datemenu-popover,
.bms-popup-background-dark .popup-menu-content.datemenu-popover,
.bms-popup-background-light .popup-menu-content.datemenu-popover {
  background-color: st-transparentize(@SC@, 0.4) !important;
  border-color: st-transparentize(@OS@, 0.94);
}
.message-list {
  border-color: st-transparentize(@OS@, 0.9);
}

/* Cartes Aujourd'hui / Horloges / Météo */
.events-button, .world-clocks-button, .weather-button {
  background-color: st-transparentize(@SCH@, 0.1) !important;
  color: @OS@ !important;
  border-radius: 20px;
}
.events-button:hover, .world-clocks-button:hover, .weather-button:hover {
  background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 8%) !important;
}
.events-button:active, .world-clocks-button:active, .weather-button:active {
  background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 12%) !important;
}
.events-button .events-box .events-title, .world-clocks-button .world-clocks-header,
.weather-button .weather-box .weather-header-box .weather-header {
  color: @P@;
  font-weight: 600;
}
.datemenu-today-button:hover { background-color: st-transparentize(@OS@, 0.92); }

/* Notifications de la liste : cartes empilées, la pile en dessous un ton plus bas */
.datemenu-popover .message, .bms-popup-surface-dark .datemenu-popover .message-list .message, .bms-popup-surface-light .datemenu-popover .message-list .message, .bms-popup-surface-transparent .datemenu-popover .message-list .message, .bms-popup-background-dark .datemenu-popover .message-list .message, .bms-popup-background-light .datemenu-popover .message-list .message {
  background-color: st-transparentize(@SCH@, 0.1) !important;
  color: @OS@ !important;
  border-radius: 20px;
}
.datemenu-popover .message:hover, .bms-popup-surface-dark .datemenu-popover .message-list .message:hover, .bms-popup-surface-light .datemenu-popover .message-list .message:hover, .bms-popup-surface-transparent .datemenu-popover .message-list .message:hover, .bms-popup-background-dark .datemenu-popover .message-list .message:hover, .bms-popup-background-light .datemenu-popover .message-list .message:hover {
  background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 8%) !important;
}
.datemenu-popover .message:active, .bms-popup-surface-dark .datemenu-popover .message-list .message:active, .bms-popup-surface-light .datemenu-popover .message-list .message:active, .bms-popup-surface-transparent .datemenu-popover .message-list .message:active, .bms-popup-background-dark .datemenu-popover .message-list .message:active, .bms-popup-background-light .datemenu-popover .message-list .message:active {
  background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 12%) !important;
}
.datemenu-popover .message:second-in-stack, .datemenu-popover .message:lower-in-stack {
  background-color: st-transparentize(@SCHG@, 0.1) !important;
}
.message-view .message {
  border-radius: 20px;
}

/* Contenu des notifications (liste et bannières) */
.message .message-header { color: @OSV@; }
.message .message-header .message-header-content .message-source-title { color: @OS@; font-weight: 600; }
.message .message-box .message-content .message-title { color: @OS@; font-weight: 600; }
.message .message-box .message-content .message-body { color: @OSV@; }
.message .message-box .message-icon.message-themed-icon {
  background-color: @SEC@;
  color: @OSEC@;
}
.message .message-header .message-expand-button,
.message .message-header .message-close-button,
.message-notification-group .message-collapse-button {
  background-color: st-transparentize(@OS@, 0.9) !important;
  color: @OS@ !important;
}
.message .message-header .message-expand-button:hover,
.message .message-header .message-close-button:hover,
.message-notification-group .message-collapse-button:hover {
  background-color: st-transparentize(@OS@, 0.82) !important;
}

/* Bouton Effacer : bouton tonal M3 */
.message-list-controls .message-list-clear-button {
  background-color: @SEC@ !important;
  color: @OSEC@ !important;
  font-weight: 600;
  padding: 6px 16px;
}
.message-list-controls .message-list-clear-button:hover {
  background-color: st-mix(@OSEC@, @SEC@, 8%) !important;
}
.message-list-controls .message-list-clear-button:active {
  background-color: st-mix(@OSEC@, @SEC@, 12%) !important;
}
.message-list-controls .message-list-clear-button:insensitive {
  background-color: st-transparentize(@OS@, 0.9) !important;
  color: st-transparentize(@OS@, 0.62) !important;
}

/* Bannières de notification (en haut de l'écran) */
.notification-banner, .bms-popup-surface-dark .message.notification-banner, .bms-popup-surface-light .message.notification-banner, .bms-popup-surface-transparent .message.notification-banner, .bms-popup-background-dark .message.notification-banner, .bms-popup-background-light .message.notification-banner {
  background-color: st-transparentize(@SCHG@, 0.05) !important;
  color: @OS@ !important;
  border-radius: 20px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}
.bms-popup-blurred .message.notification-banner, .bms-popup-blurred.message.notification-banner {
  background-color: st-transparentize(@SCHG@, 0.4) !important;
}
.notification-banner:hover { background-color: st-mix(@OS@, st-transparentize(@SCHG@, 0.05), 8%) !important; }
.notification-button {
  background-color: @SEC@ !important;
  color: @OSEC@ !important;
  border-radius: 999px;
  font-weight: 600;
}
.notification-button:hover { background-color: st-mix(@OSEC@, @SEC@, 8%) !important; }
.notification-button:active { background-color: st-mix(@OSEC@, @SEC@, 12%) !important; }

/* ===== Dock Material You (extension Material GNOME) : étagère ChromeOS flottante ===== */
/* Le conteneur réserve la place ; la marge laisse flotter la barre comme les îlots du haut.
   La taille des icônes vient des réglages de l'extension : la barre suit (icône + 2 × 6 + 2 × 6). */
#materialDock {
  padding: 6px 8px 8px 8px;
}
.material-dock {
  padding: 6px 10px;
  background-color: @SC@;
  background-gradient-direction: vertical;
  background-gradient-start: @SC@;
  background-gradient-end: @SC@;
  border-radius: 999px;
}
.material-dock-apps {
  spacing: 6px;
}
/* Lanceur : anneau dans un bouton rond, rempli quand la grille d'applis est ouverte */
.material-dock-launcher {
  width: 52px;
  height: 52px;
  border-radius: 999px;
  transition-duration: 150ms;
}
.material-dock-launcher:hover, .material-dock-launcher:focus {
  background-color: st-transparentize(@OS@, 0.92);
}
.material-dock-launcher:active {
  background-color: st-transparentize(@OS@, 0.88);
}
.material-dock-launcher:checked {
  background-color: @SEC@;
}
.material-dock-launcher-ring {
  width: 18px;
  height: 18px;
  border: 2px solid @OS@;
  border-radius: 999px;
}
.material-dock-launcher:checked .material-dock-launcher-ring {
  border-color: @OSEC@;
}
/* Icônes d'applis : rondes, calques d'état M3 */
.material-dock .material-dock-icon {
  padding: 6px;
  margin: 0;
  border-radius: 999px;
  background-color: transparent;
  transition-duration: 150ms;
}
.material-dock .material-dock-icon:hover {
  background-color: st-transparentize(@OS@, 0.92);
}
.material-dock .material-dock-icon:active,
.material-dock .material-dock-icon:highlighted {
  background-color: st-transparentize(@OS@, 0.88);
}
.material-dock .material-dock-icon:focus {
  box-shadow: inset 0 0 0 2px @P@ !important;
  background-color: transparent;
}
.material-dock .material-dock-icon .overview-icon {
  padding: 0;
  background-color: transparent;
}
/* Appli ouverte : petit trait sous l'icône, plus long et en primary pour l'appli active */
.material-dock .material-dock-icon .app-grid-running-dot {
  width: 10px;
  height: 3px;
  border-radius: 2px;
  background-color: @OSV@;
  offset-y: 5px;
  transition-duration: 200ms;
}
.material-dock .material-dock-icon.focused .app-grid-running-dot {
  width: 20px;
  background-color: @P@;
}
/* Réglages rapides dans le dock (réglage de l'extension) : pastille tonale à droite, comme la
   zone d'état de ChromeOS. Hors de #panel, le bouton perd les styles de la barre : on les redonne. */
.material-dock-status {
  spacing: 6px;
}
.material-dock .panel-button {
  -natural-hpadding: 14px;
  -minimum-hpadding: 8px;
  border-radius: 999px;
  background-color: @SCH@;
  background-gradient-direction: vertical;
  background-gradient-start: @SCH@;
  background-gradient-end: @SCH@;
  color: @OS@;
  font-weight: bold;
  transition-duration: 150ms;
}
.material-dock .panel-button:hover, .material-dock .panel-button:focus {
  box-shadow: inset 0 0 0 100px st-transparentize(@OS@, 0.92);
}
.material-dock .panel-button:active {
  box-shadow: inset 0 0 0 100px st-transparentize(@OS@, 0.88);
}
.material-dock .panel-button:checked {
  background-color: @SEC@;
  background-gradient-start: @SEC@;
  background-gradient-end: @SEC@;
  color: @OSEC@;
  box-shadow: none;
}
.material-dock .panel-button .system-status-icon {
  icon-size: 1.25em;
  padding: 0;
  margin: 0 3px;
}
.material-dock .panel-button .panel-status-indicators-box {
  spacing: 4px;
}
/* Hauteur, taille du texte et marge viennent de l'extension (la pastille suit la taille du dock) ;
   les icônes sont en em pour suivre le texte */
/* Glisser-déposer : emplacement où l'icône tombera, de la taille d'une icône */
.material-dock-placeholder {
  border-radius: 999px;
  background-color: st-transparentize(@OS@, 0.88);
}
/* Aperçus des fenêtres au survol */
.material-dock-preview {
  background-color: @SCHG@;
  border-radius: 20px;
  padding: 6px;
  spacing: 4px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
}
.material-dock-preview-item {
  border-radius: 14px;
  padding: 4px 8px 8px 8px;
  color: @OS@;
  transition-duration: 150ms;
}
.material-dock-preview-item:hover, .material-dock-preview-item:focus {
  background-color: st-transparentize(@OS@, 0.92);
}
.material-dock-preview-item:active {
  background-color: st-transparentize(@OS@, 0.88);
}
.material-dock-preview-header {
  spacing: 4px;
  padding-bottom: 6px;
}
.material-dock-preview-title {
  font-size: 0.9em;
  font-weight: 500;
}
.material-dock-preview-close {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  color: @OSV@;
}
.material-dock-preview-close StIcon {
  icon-size: 14px;
}
.material-dock-preview-close:hover {
  background-color: st-transparentize(@OS@, 0.88);
  color: @OS@;
}
/* Appli sans fenêtre : juste son nom, en info-bulle */
.material-dock-preview.material-dock-preview-name-only {
  background-color: @SCH@;
  border-radius: 10px;
  padding: 6px 12px;
}
.material-dock-preview-name {
  color: @OS@;
}
/* ===== Fenêtres de dialogue et autres surfaces sous Blur my Shell =====
   Sans ces règles, son voile sombre (rgba(30,30,33,0.5)) reste derrière, y compris en style clair :
   texte foncé sur fond foncé (fin de session, mot de passe…). Teinte surface_container_high translucide. */
.modal-dialog, .run-dialog, .clipboard-dialog { color: @OS@; }
.bms-popup-surface-dark .modal-dialog,
.bms-popup-surface-light .modal-dialog,
.bms-popup-surface-transparent .modal-dialog,
.bms-popup-background-dark .modal-dialog,
.bms-popup-background-light .modal-dialog,
.bms-popup-surface-dark .run-dialog,
.bms-popup-surface-light .run-dialog,
.bms-popup-surface-transparent .run-dialog,
.bms-popup-background-dark .run-dialog,
.bms-popup-background-light .run-dialog,
.bms-popup-surface-dark .clipboard-dialog,
.bms-popup-surface-light .clipboard-dialog,
.bms-popup-surface-transparent .clipboard-dialog,
.bms-popup-background-dark .clipboard-dialog,
.bms-popup-background-light .clipboard-dialog {
  background-color: st-transparentize(@SCHG@, 0.2) !important;
  border: 1px solid st-transparentize(@OS@, 0.92);
  color: @OS@;
}
.bms-popup-surface-dark .switcher-list,
.bms-popup-surface-light .switcher-list,
.bms-popup-surface-transparent .switcher-list,
.bms-popup-background-dark .switcher-list,
.bms-popup-background-light .switcher-list,
.bms-popup-surface-dark .resize-popup,
.bms-popup-surface-light .resize-popup,
.bms-popup-surface-transparent .resize-popup,
.bms-popup-background-dark .resize-popup,
.bms-popup-background-light .resize-popup,
.bms-popup-surface-dark .candidate-popup-content,
.bms-popup-surface-light .candidate-popup-content,
.bms-popup-surface-transparent .candidate-popup-content,
.bms-popup-background-dark .candidate-popup-content,
.bms-popup-background-light .candidate-popup-content,
.bms-popup-surface-dark .screenshot-ui-panel,
.bms-popup-surface-light .screenshot-ui-panel,
.bms-popup-surface-transparent .screenshot-ui-panel,
.bms-popup-background-dark .screenshot-ui-panel,
.bms-popup-background-light .screenshot-ui-panel {
  background-color: st-transparentize(@SCHG@, 0.25) !important;
  color: @OS@;
}

/* ===== Alt+Tab Material You (extension) : grandes miniatures ===== */
/* Rayon et marge viennent des réglages de l'extension (style en ligne) */
.material-switcher.switcher-list {
  background-color: @SCHG@;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
}
.material-switcher .switcher-list-item-container {
  spacing: 8px;
}
.material-switcher .item-box {
  padding: 10px;
  background-color: transparent;
  transition-duration: 150ms;
}
.material-switcher .item-box:hover {
  background-color: st-transparentize(@OS@, 0.92);
}
.material-switcher .item-box:selected {
  background-color: @SEC@;
  color: @OSEC@;
}
.material-switcher .item-box:focus {
  box-shadow: none !important;
}
.material-switcher-header {
  spacing: 8px;
  padding: 0 2px 8px 2px;
}
.material-switcher-title {
  font-size: 0.95em;
  font-weight: 500;
}
.material-switcher .item-box:selected .material-switcher-title {
  color: @OSEC@;
}

/* ===== Réglages rapides Material You (esprit Android 14-16) =====
   Tuiles éteintes en pilule surface_container_highest, allumées en primary avec des coins moins
   ronds (comme Android 16), curseurs épais en pilule, boutons du haut en cercles tonaux.
   Avec Blur my Shell (flou des menus) : son flou est gardé, teinté par la surface Material au lieu
   de son voile gris ; ses règles (2 classes, !important) sont battues par 3 classes. */
.quick-settings {
  padding: 16px;
  border-radius: 24px;
  background-color: @SC@;
}
.bms-popup-surface-dark .popup-menu-content.quick-settings,
.bms-popup-surface-light .popup-menu-content.quick-settings,
.bms-popup-surface-transparent .popup-menu-content.quick-settings,
.bms-popup-background-dark .popup-menu-content.quick-settings,
.bms-popup-background-light .popup-menu-content.quick-settings {
  background-color: st-transparentize(@SC@, 0.4) !important;
  border-color: st-transparentize(@OS@, 0.94);
}
.quick-settings-grid {
  spacing-rows: 10px;
  spacing-columns: 10px;
}

/* Tuiles */
.quick-toggle, .quick-toggle-has-menu {
  min-height: 3.6em;
}
.quick-toggle {
  background-color: st-transparentize(@SCH@, 0.1) !important;
  color: @OS@ !important;
  transition-duration: 150ms;
}
.quick-toggle:hover { background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 8%) !important; }
.quick-toggle:active { background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 12%) !important; }
.quick-toggle:checked {
  background-color: @P@ !important;
  color: @OP@ !important;
  border-radius: 20px;
}
.quick-toggle:checked:hover { background-color: st-mix(@OP@, @P@, 8%) !important; }
.quick-toggle:checked:active { background-color: st-mix(@OP@, @P@, 12%) !important; }
.quick-toggle:focus, .quick-toggle-has-menu .quick-toggle-menu-button:focus {
  box-shadow: inset 0 0 0 2px @OS@ !important;
}
.quick-toggle .quick-toggle-title { font-weight: 600; }
.quick-toggle .quick-toggle-subtitle { color: @OSV@; }
.quick-toggle:checked .quick-toggle-subtitle { color: st-transparentize(@OP@, 0.2); }
.quick-toggle .quick-toggle-icon { icon-size: 1.2em; }

/* Tuile avec menu : les deux moitiés suivent la forme de la tuile */
.quick-toggle-has-menu .quick-toggle-menu-button {
  background-color: st-transparentize(@SCH@, 0.1) !important;
  color: @OS@ !important;
}
.quick-toggle-has-menu .quick-toggle-menu-button:hover { background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 8%) !important; }
.quick-toggle-has-menu .quick-toggle-menu-button:active { background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 12%) !important; }
.quick-toggle-has-menu .quick-toggle-menu-button:checked {
  background-color: @P@ !important;
  color: @OP@ !important;
}
.quick-toggle-has-menu .quick-toggle-menu-button:checked:hover { background-color: st-mix(@OP@, @P@, 8%) !important; }
.quick-toggle-has-menu .quick-toggle-menu-button:checked:active { background-color: st-mix(@OP@, @P@, 12%) !important; }
.quick-toggle-has-menu:checked .quick-toggle:ltr { border-radius: 20px 0 0 20px; }
.quick-toggle-has-menu:checked .quick-toggle:rtl { border-radius: 0 20px 20px 0; }
.quick-toggle-has-menu:checked .quick-toggle:ltr:last-child,
.quick-toggle-has-menu:checked .quick-toggle:rtl:last-child { border-radius: 20px; }
.quick-toggle-has-menu:checked .quick-toggle-menu-button:ltr { border-radius: 0 20px 20px 0; }
.quick-toggle-has-menu:checked .quick-toggle-menu-button:rtl { border-radius: 20px 0 0 20px; }
.quick-toggle-has-menu .quick-toggle-separator { background-color: st-transparentize(@OS@, 0.88); }
.quick-toggle-has-menu:checked .quick-toggle-separator { background-color: st-transparentize(@OP@, 0.75); }

/* Curseurs : piste épaisse en pilule, la poignée termine la partie remplie */
.quick-settings .slider {
  -barlevel-height: 16px;
  -slider-handle-radius: 8px;
  -barlevel-background-color: st-transparentize(@SEC@, 0.15);
  -barlevel-active-background-color: @P@;
  color: @P@;
}
.quick-settings .slider:hover { color: @P@; }
.quick-slider .icon-button { color: @OSV@; }

/* Boutons du haut (batterie, capture, paramètres, verrou, éteindre) en cercles tonaux */
.quick-settings-system-item .icon-button,
.quick-settings-system-item .power-item {
  background-color: st-transparentize(@SCH@, 0.1) !important;
  color: @OS@ !important;
  border-radius: 999px;
}
.quick-settings-system-item .icon-button:hover { background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 8%) !important; }
.quick-settings-system-item .icon-button:active { background-color: st-mix(@OS@, st-transparentize(@SCH@, 0.1), 12%) !important; }
.quick-settings-system-item .power-item { padding-left: 14px; padding-right: 14px; }

/* Sous-menus (Wi-Fi, Bluetooth…) */
.quick-settings .quick-toggle-menu {
  background-color: @SCHG@;
  border-radius: 24px;
}
.bms-popup-surface-dark .quick-settings .quick-toggle-menu,
.bms-popup-surface-light .quick-settings .quick-toggle-menu,
.bms-popup-surface-transparent .quick-settings .quick-toggle-menu,
.bms-popup-background-dark .quick-settings .quick-toggle-menu,
.bms-popup-background-light .quick-settings .quick-toggle-menu {
  background-color: st-transparentize(@SCHG@, 0.25) !important;
  border-color: transparent;
}
.quick-toggle-menu .header .icon { background-color: @SCH@; }
.quick-toggle-menu .header .icon.active { background-color: @P@; color: @OP@; }

/* Info-bulle du nom de l'appli : tooltip M3 */
.dash-label {
  background-color: @SCH@;
  color: @OS@;
  border-radius: 10px;
  padding: 6px 12px;
  border: none;
  box-shadow: none;
}
"""
ROLES = {"SCH": "surface_container_highest", "OV": "outline_variant", "OP": "on_primary", "SC": "surface_container", "SCHG": "surface_container_high", "OS": "on_surface", "OSV": "on_surface_variant", "P": "primary",
         "PC": "primary_container", "OPC": "on_primary_container",
         "SEC": "secondary_container", "OSEC": "on_secondary_container", "ERR": "error"}

def build(variant):
    css = extract(variant)
    css = css.replace("-st-accent-fg-color", color("on_primary", variant)).replace("-st-accent-color", color("primary", variant))
    for hexa, role in MAPPINGS[variant].items():
        role, colors = role if isinstance(role, tuple) else (role, variant)
        css = re.sub(re.escape(hexa) + r"\b", color(role, colors), css, flags=re.I)
    css = re.sub(r"(#panel \{\s*background-color: )#000000;", r"\g<1>" + color("surface", variant) + ";", css)
    extra = EXTRA
    for key, role in ROLES.items():
        extra = extra.replace("@%s@" % key, color(role, variant))
    return ("/* Material You pour GNOME Shell (%s) — reconstruit depuis le thème par défaut de GNOME installé */\n"
            % ("sombre" if variant == "dark" else "clair")) + css + extra, bms_rules(extra, variant)


def bms_rules(extra, variant):
    """Règles de EXTRA visant Blur my Shell (sélecteurs avec .bms-), réduites à ces sélecteurs."""
    out = []
    text = re.sub(r"/\*.*?\*/", "", extra, flags=re.S)
    text = re.sub(r"\{\{(.*?)\}\}", "\x00\\1\x01", text)  # les {{…}} de matugen gêneraient les accolades
    for selectors, body in re.findall(r"([^{}]+)\{([^{}]*)\}", text):
        keep = []
        for sel in (s.strip() for s in selectors.split(",") if "bms-" in s):
            # #uiGroup (là où Blur my Shell met ses classes de style) : un id bat toutes ses règles
            # quel que soit l'ordre de chargement des extensions
            root = "#uiGroup.material-%s" % variant
            if sel.startswith((".bms-popup-surface-", ".bms-popup-background-")):
                keep.append(root + sel)
            keep.append(root + " " + sel)
        if keep:
            body = body.replace("\x00", "{{").replace("\x01", "}}")
            out.append(",\n".join(keep) + " {" + body + "}")
    return "\n/* ----- style %s ----- */\n" % ("sombre" if variant == "dark" else "clair") + "\n".join(out) + "\n"

base = dst[:-len(".css")] if dst.endswith(".css") else dst
bms = "/* Material GNOME : priorité sur Blur my Shell (chargée comme feuille d'extension) */\n"
for variant in ("dark", "light"):
    theme, rules = build(variant)
    open("%s-%s.css" % (base, variant), "w").write(theme)
    bms += rules
open("%s-bms.css" % base, "w").write(bms)
