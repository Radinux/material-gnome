#!/usr/bin/env python3
"""Construit le modèle matugen du shell à partir du thème sombre par défaut de GNOME installé."""
import re, subprocess, sys
dst = sys.argv[1]
css = subprocess.run(["gresource", "extract", "/usr/share/gnome-shell/gnome-shell-theme.gresource",
                      "/org/gnome/shell/theme/gnome-shell-dark.css"], capture_output=True, text=True, check=True).stdout
c = lambda role: "{{colors.%s.dark.hex}}" % role
css = css.replace("-st-accent-fg-color", c("on_primary")).replace("-st-accent-color", c("primary"))
mapping = {
    "#ffffff": "on_surface", "#fafafb": "on_surface",
    "#222226": "surface", "#2e2e33": "surface_container", "#36363a": "surface_container_high",
    "#38383b": "surface_container_high", "#47474c": "surface_container_highest", "#424247": "surface_container_highest",
    "#4a4a4f": "surface_container_highest", "#333333": "surface_container_highest",
    "#56565c": "outline_variant", "#4d4d4d": "outline_variant",
    "#b2b2b4": "on_surface_variant", "#9b9b9d": "on_surface_variant", "#c01c28": "error",
}
for hexa, role in mapping.items():
    css = re.sub(re.escape(hexa) + r"\b", c(role), css, flags=re.I)
css = re.sub(r"(#panel \{\s*background-color: )#000000;", r"\g<1>" + c("surface") + ";", css)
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

/* Fenêtre maximisée (extension Material Panel) : les îlots fusionnent en une barre collée au bord */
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
/* Status Tray (icônes épinglées) : garder ses 2 px, sinon la règle au-dessus, plus spécifique
   que sa feuille de style, élargit ses boutons et ses icônes disparaissent */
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
/* Jours de la semaine : simple texte, sans cases */
.calendar .calendar-day-heading {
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
  border-radius: 16px;
}
.datemenu-calendar-column {
  spacing: 4px;
}

/* ===== Dock Material You (Dash to Dock sans son thème intégré) ===== */
/* Fond : surface_container, coins concentriques avec les icônes (18 + 10 de padding) */
#dashtodockContainer #dash .dash-background {
  background-color: @SC@;
  border-radius: 28px;
  padding: 10px;
}
/* Icônes : pilule arrondie, calque d'état au survol */
#dashtodockContainer #dash .dash-item-container .overview-tile .overview-icon,
#dashtodockContainer #dash .dash-item-container .show-apps .overview-icon {
  border-radius: 18px;
  background-color: transparent;
  transition-duration: 150ms;
}
#dashtodockContainer #dash .dash-item-container .overview-tile:hover .overview-icon,
#dashtodockContainer #dash .dash-item-container .show-apps:hover .overview-icon {
  background-color: st-transparentize(@OS@, 0.92);
}
#dashtodockContainer #dash .dash-item-container .overview-tile:active .overview-icon {
  background-color: st-transparentize(@OS@, 0.88);
}
/* Appli au premier plan : indicateur actif secondary_container (comme la barre de navigation M3) */
#dashtodockContainer #dash .dash-item-container .overview-tile.focused .overview-icon {
  background-color: @SEC@;
}
#dashtodockContainer #dash .dash-item-container .overview-tile.focused:hover .overview-icon {
  background-color: st-mix(@SEC@, @OSEC@, 92%);
}
/* Indicateur d'appli ouverte : petit point, qui s'allonge en pilule primary pour l'appli active */
#dashtodockContainer #dash .app-grid-running-dot {
  background-color: @OSV@;
  width: 6px;
  height: 4px;
  border-radius: 2px;
  transition-duration: 200ms;
}
#dashtodockContainer #dash .overview-tile.focused .app-grid-running-dot {
  background-color: @P@;
  width: 16px;
}
/* Séparateur */
#dashtodockContainer #dash .dash-separator {
  background-color: @OV@;
}
/* Info-bulle du nom de l'appli : tooltip M3 */
#dashtodockContainer .dash-label, .dash-label {
  background-color: @SCH@;
  color: @OS@;
  border-radius: 10px;
  padding: 6px 12px;
  border: none;
  box-shadow: none;
}
"""
ROLES = {"SCH": "surface_container_highest", "OV": "outline_variant", "OP": "on_primary", "SC": "surface_container", "OS": "on_surface", "OSV": "on_surface_variant", "P": "primary",
         "PC": "primary_container", "OPC": "on_primary_container",
         "SEC": "secondary_container", "OSEC": "on_secondary_container"}
for key, role in ROLES.items():
    EXTRA = EXTRA.replace("@%s@" % key, c(role))
css += EXTRA
open(dst, "w").write("/* Material You pour GNOME Shell — reconstruit depuis le thème par défaut de GNOME installé */\n" + css)
