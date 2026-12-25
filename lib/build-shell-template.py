#!/usr/bin/env python3
"""Builds the matugen templates of the shell, light and dark, from the installed GNOME default themes:
gnome-shell-dark.css (matugen dark colors) and gnome-shell-light.css (light colors; the overview
stays dark, like in GNOME). The argument is the template path without variant (…/gnome-shell.css):
both templates are written next to it, as -dark.css and -light.css.
Plus -bms.css: our rules that replace Blur my Shell's, light and dark (material-light /
material-dark class on #uiGroup, set by the extension). St gives extension stylesheets precedence
over the theme's (an extension !important beats any theme !important): the Material GNOME extension
loads this one as an extension stylesheet, where the most specific rule wins."""
import re, subprocess, sys
dst = sys.argv[1]

def extract(variant):
    return subprocess.run(["gresource", "extract", "/usr/share/gnome-shell/gnome-shell-theme.gresource",
                           "/org/gnome/shell/theme/gnome-shell-%s.css" % variant],
                          capture_output=True, text=True, check=True).stdout

def color(role, variant):
    return "{{colors.%s.%s.hex}}" % (role, variant)

# GNOME theme colors → Material You roles: (role, color variant)
MAPPINGS = {
    "dark": {
        "#ffffff": "on_surface", "#fafafb": "on_surface",
        "#222226": "surface", "#2e2e33": "surface_container", "#36363a": "surface_container_high",
        "#38383b": "surface_container_high", "#47474c": "surface_container_highest", "#424247": "surface_container_highest",
        "#4a4a4f": "surface_container_highest", "#333333": "surface_container_highest",
        "#56565c": "outline_variant", "#4d4d4d": "outline_variant",
        "#b2b2b4": "on_surface_variant", "#9b9b9d": "on_surface_variant", "#c01c28": "error",
    },
    # Light: background and text swapped; #ffffff stays (white text of the dark overview);
    # the dark greys of the overview (dash, search, folders) take the dark colors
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
/* ===== Material 3 switches =====
   A 52 × 32 track, outlined when off; the handle (bound to the track's height, its margins
   make its size) small and in the outline color when off, grown in on-primary when on.
   Under the pointer, a state layer around the handle. */
.toggle-switch {
  width: 52px;
  height: 32px;
  border-radius: 999px;
  border: 2px solid @OUT@;
  background: @SCH@;
  transition-duration: 150ms;
}
.toggle-switch:hover {
  background: @SCH@;
}
.toggle-switch .handle {
  margin: 8px;
  width: 16px;
  border-radius: 999px;
  background: @OUT@;
  box-shadow: none;
  transition-duration: 150ms;
}
.toggle-switch:hover .handle {
  background: @OSV@;
  box-shadow: 0 0 0 12px st-transparentize(@OS@, 0.92);
}
.toggle-switch:checked {
  background: @P@;
  border-color: @P@;
}
.toggle-switch:checked:hover {
  background: @P@;
}
.toggle-switch:checked .handle {
  margin: 4px;
  width: 24px;
  background: @OP@;
}
.toggle-switch:checked:hover .handle {
  background: @PC@;
  box-shadow: 0 0 0 8px st-transparentize(@P@, 0.92);
}
.toggle-switch:insensitive {
  background: st-transparentize(@SCH@, 0.88);
  border-color: st-transparentize(@OS@, 0.88);
}
.toggle-switch:insensitive .handle {
  background: st-transparentize(@OS@, 0.62);
}
.toggle-switch:checked:insensitive {
  background: st-transparentize(@OS@, 0.88);
  border-color: transparent;
}
.toggle-switch:checked:insensitive .handle {
  background: @S@;
}

/* ===== Material 3 top bar ===== */

/* Floating islands: the bar is transparent, each box becomes a pill */
#panel {
  margin: 6px 8px 0 8px;
  height: 2.9em;
  border-radius: 999px;
  background-color: transparent;
}
#panel #panelLeft, #panel #panelCenter, #panel #panelRight {
  background-color: @SC@;
  /* single-color gradient: forces St to draw the exact rounding (otherwise the ends are not quite round) */
  background-gradient-direction: vertical;
  background-gradient-start: @SC@;
  background-gradient-end: @SC@;
  border-radius: 999px;  /* brought down by St to half of the real height */
  /* With the chips' 2 px: a chip is 4 px from every edge of its island, ends included */
  padding: 0 2px;
  transition-duration: 250ms;
}

/* Full bar (Material GNOME extension, setting panel-style): behind the islands, in surface (one
   tone below the windows' surface_container header bars: the bar stays apart from a maximized
   window); the islands, which neither move nor change size, fade out on it (only their chips are
   left); the extension unfolds it from the bar's shape to the edges and sets its corners */
.material-panel-bar {
  background-color: @S@;
}
#panel.material-attached #panelLeft, #panel.material-attached #panelCenter, #panel.material-attached #panelRight {
  background-color: transparent;
  background-gradient-direction: none;
}

/* Camera or microphone in use: a green chip at the start of the right island, like Android's
   privacy chip (the same green in every palette, the color people know) */
#panel .panel-button.material-privacy {
  -natural-hpadding: 0;
  -minimum-hpadding: 0;
}
.material-privacy-chip {
  background-color: @PRIV@;
  color: @OPRIV@;
  border-radius: 999px;
  margin: 4px 2px;
  padding: 0 10px;
  spacing: 6px;
}
.material-privacy-icon {
  icon-size: 1.1em;
}

/* Media (Material GNOME extension): a chip after the clock while something plays, in the cover's
   colors (set by the extension; the theme's below until a cover is there), of a set width (its
   menu's card is as wide): round cover at the chip's start (3 px inset), title and artist (scrolling
   when too long), previous / play-pause (filled) / next, and the part
   played filling the chip from behind the cover. A card in its menu. */
/* A dot between the clock and the media chip (opens and closes with it) */
.material-media-dot-box {
  padding: 0 6px;
}
.material-media-dot {
  width: 6px;
  height: 6px;
  border-radius: 3px;
  background-color: @OSV@;
}
#panel #panelCenter .panel-button.material-media {
  -natural-hpadding: 0;
  -minimum-hpadding: 0;
}
.material-media-chip {
  width: 25em;
  padding: 0 3px;
  spacing: 10px;
}
.material-media-chip-fill {
  border-radius: 999px;
  background-color: st-transparentize(@P@, 0.78);
}
.material-media-chip-cover {
  width: 29px;
  height: 29px;
  border-radius: 999px;
  background-color: @SCHG@;
  color: @OS@;
  background-size: cover;
  background-position: center;
}
.material-media-chip-buttons {
  spacing: 8px;
}
.material-media-chip-button {
  width: 29px;
  height: 29px;
  border-radius: 999px;
  color: @OSEC@;
}
.material-media-chip-button StIcon {
  icon-size: 16px;
}
.material-media-chip-button:hover {
  background-color: st-transparentize(@OSEC@, 0.82);
}
.material-media-chip-button:active {
  background-color: st-transparentize(@OSEC@, 0.72);
}
.material-media-chip-button:insensitive {
  color: st-transparentize(@OSEC@, 0.62);
}
/* Play / pause: the filled one, as in the card */
.material-media-chip-play {
  width: 38px;
  background-color: @P@;
  color: @OP@;
}
.material-media-chip-play:hover {
  background-color: st-lighten(@P@, 10%);
}
.material-media-chip-play:active {
  background-color: st-lighten(@P@, 16%);
}
.material-media-item, .material-media-item:hover {
  padding: 6px;
  background-color: transparent;
}
/* The card: in the cover's colors (set by media.js), the theme's without a cover */
.material-media-card {
  spacing: 12px;
}
.material-media-head-row {
  spacing: 4px;
}
.material-media-head {
  border-radius: 22px;
  padding: 4px;
}
.material-media-head:hover, .material-media-head:focus {
  background-color: st-transparentize(@OS@, 0.92);
}
.material-media-head > StBoxLayout {
  spacing: 16px;
}
.material-media-art {
  width: 104px;
  height: 104px;
  border-radius: 18px;
  background-color: @SCHG@;
  color: @OSV@;
  background-size: cover;
  background-position: center;
}
.material-media-info {
  spacing: 2px;
}
.material-media-title {
  font-weight: bold;
  font-size: 1.25em;
  color: @OS@;
}
.material-media-artist {
  color: @OSV@;
}
.material-media-album {
  font-size: 0.85em;
  color: @OSV@;
}
.material-media-toggle {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  color: @OS@;
  transition-duration: 150ms;
}
.material-media-toggle StIcon {
  icon-size: 18px;
}
.material-media-toggle:hover, .material-media-toggle:focus {
  background-color: st-transparentize(@OS@, 0.9);
}
.material-media-toggle:active {
  background-color: st-transparentize(@OS@, 0.84);
}
.material-media-toggle:checked {
  background-color: @SEC@;
  color: @OSEC@;
}
.material-media-toggle:checked:hover, .material-media-toggle:checked:focus {
  background-color: st-mix(@OSEC@, @SEC@, 10%);
}
/* Lyrics: the line being sung bold, the others dimmed; faded at the top and bottom */
.material-media-lyrics {
  height: 260px;
  -st-vfade-offset: 64px;
}
.material-media-lyrics-box {
  spacing: 2px;
  padding: 40px 0;
}
.material-media-lyric {
  border-radius: 12px;
  padding: 4px 12px;
  font-size: 1.1em;
  font-weight: bold;
  color: @OSV@;
  transition-duration: 200ms;
}
.material-media-lyric:hover {
  box-shadow: inset 0 0 0 100px st-transparentize(@OS@, 0.94);
}
.material-media-lyric:checked {
  font-size: 1.3em;
  color: @OS@;
}
.material-media-lyrics-empty {
  padding-top: 90px;
  color: @OSV@;
}
.material-media-progress {
  spacing: 2px;
  padding: 0 6px;
}
.material-media-slider {
  -barlevel-height: 6px;
  -barlevel-background-color: @SCHG@;
  -barlevel-active-background-color: @P@;
  -slider-handle-radius: 8px;
  color: @P@;
}
.material-media-time {
  font-size: 0.8em;
  font-feature-settings: "tnum";
  color: @OSV@;
}
.material-media-controls {
  padding: 0 6px;
}
.material-media-controls-middle {
  spacing: 16px;
}
.material-media-control {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  color: @OS@;
  transition-duration: 150ms;
}
.material-media-control StIcon {
  icon-size: 20px;
}
.material-media-control:hover, .material-media-control:focus {
  background-color: st-transparentize(@OS@, 0.9);
}
.material-media-control:active {
  background-color: st-transparentize(@OS@, 0.84);
}
.material-media-control:insensitive {
  color: st-transparentize(@OS@, 0.62);
}
.material-media-control.material-media-play {
  width: 68px;
  height: 52px;
  border-radius: 999px;
  background-color: @P@;
  color: @OP@;
}
.material-media-control.material-media-play:hover, .material-media-control.material-media-play:focus {
  background-color: st-mix(@OP@, @P@, 12%);
}
.material-media-control.material-media-play:active {
  background-color: st-mix(@OP@, @P@, 20%);
}
/* The app and its volume, under a thin line */
.material-media-footer {
  spacing: 12px;
  padding: 10px 2px 0 2px;
  border-top: 1px solid st-transparentize(@OS@, 0.88);
}
.material-media-app {
  border-radius: 999px;
  padding: 4px 10px 4px 6px;
  color: @OS@;
  transition-duration: 150ms;
}
.material-media-app:hover, .material-media-app:focus {
  background-color: st-transparentize(@OS@, 0.9);
}
.material-media-app:active {
  background-color: st-transparentize(@OS@, 0.84);
}
.material-media-app-box {
  spacing: 8px;
}
.material-media-app-name {
  font-weight: bold;
}
.material-media-volume {
  spacing: 10px;
}
.material-media-volume-icon {
  icon-size: 16px;
  color: @OSV@;
}
.material-media-players {
  spacing: 6px;
}
.material-media-player {
  border-radius: 999px;
  padding: 6px 10px;
  background-color: @SCHG@;
}
.material-media-player:checked {
  background-color: @SEC@;
}
.material-media-player:hover {
  background-color: st-mix(@OS@, @SCHG@, 8%);
}

/* Weather (Material GNOME extension): a chip before the clock, the two as one pill cut in two
   (M3 split button: the clock's color and height, 2 px apart, 8 px inner corners: the extension
   sets the corners from the height, St scaling them all down when one is larger; no transparent
   border as GNOME gives its buttons, which would make it shorter than the clock); a card in its
   menu, centered on the screen */
#panel #panelCenter .panel-button.material-weather {
  background-color: @PC@;
  color: @OPC@;
  margin: 4px 0 4px 2px;
  border-width: 0;
  border-radius: 18px 8px 8px 18px;
  -natural-hpadding: 10px;
  -minimum-hpadding: 8px;
}
#panel #panelCenter .panel-button.material-weather:hover, #panel #panelCenter .panel-button.material-weather:focus {
  box-shadow: inset 0 0 0 100px st-transparentize(@OPC@, 0.92);
}
#panel #panelCenter .panel-button.material-weather:active, #panel #panelCenter .panel-button.material-weather:checked {
  background-color: @PC@;
  color: @OPC@;
  box-shadow: inset 0 0 0 100px st-transparentize(@OPC@, 0.88);
}
#panel .panel-button.clock-display.material-weather-joined .clock {
  border-radius: 8px 18px 18px 8px;
}
.material-weather-chip {
  spacing: 6px;
}
.material-weather-chip-icon {
  icon-size: 16px;
}
.material-weather-chip-temp {
  font-weight: bold;
}
.material-weather-item, .material-weather-item:hover {
  padding: 6px;
  background-color: transparent;
}
.material-weather-card {
  width: 24em;
  spacing: 8px;
}
.material-weather-head {
  spacing: 4px;
}
.material-weather-place {
  border-radius: 18px;
  padding: 6px 10px;
}
.material-weather-place:hover, .material-weather-place:focus {
  background-color: st-transparentize(@OS@, 0.92);
}
.material-weather-place-name {
  font-weight: bold;
  font-size: 1.15em;
  color: @OS@;
}
.material-weather-updated {
  font-size: 0.85em;
  color: @OSV@;
}
.material-weather-refresh {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  color: @OS@;
}
.material-weather-refresh StIcon {
  icon-size: 18px;
}
.material-weather-refresh:hover, .material-weather-refresh:focus {
  background-color: st-transparentize(@OS@, 0.92);
}
.material-weather-refresh:insensitive {
  color: st-transparentize(@OS@, 0.62);
}
.material-weather-now {
  spacing: 14px;
  padding: 0 8px;
}
.material-weather-now-icon {
  icon-size: 48px;
  color: @P@;
}
.material-weather-now-temp {
  font-size: 2.6em;
  font-weight: 300;
  color: @OS@;
}
.material-weather-now-condition {
  font-weight: bold;
  color: @OS@;
}
.material-weather-now-detail {
  font-size: 0.9em;
  color: @OSV@;
}
/* One strip: wind, humidity, the next sunrise or sunset (three thirds, no titles) */
.material-weather-details {
  padding: 8px 4px;
  border-radius: 16px;
  background-color: @SCHG@;
}
.material-weather-detail {
  spacing: 6px;
}
.material-weather-detail-icon {
  icon-size: 16px;
  color: @P@;
}
.material-weather-detail-value {
  color: @OS@;
}
/* Next hours: one tonal block scrolled sideways, as the days, faded where cut */
.material-weather-hours-scroll {
  -st-hfade-offset: 24px;
  border-radius: 16px;
  background-color: @SCHG@;
}
.material-weather-hours {
  padding: 8px 4px;
}
.material-weather-hour {
  width: 48px;
  spacing: 4px;
}
.material-weather-hour-time {
  font-size: 0.8em;
  color: @OSV@;
}
.material-weather-hour-icon {
  icon-size: 18px;
  color: @OS@;
}
.material-weather-hour-temp {
  font-weight: bold;
  color: @OS@;
}
.material-weather-chance {
  font-size: 0.75em;
  color: @P@;
}
/* Next days: their range of temperatures within the days' */
.material-weather-days {
  spacing: 0;
  padding: 6px 12px;
  border-radius: 16px;
  background-color: @SCHG@;
}
.material-weather-day {
  spacing: 8px;
  padding: 2px 0;
}
.material-weather-day-name {
  color: @OS@;
}
.material-weather-day-icon {
  icon-size: 18px;
  color: @OS@;
}
.material-weather-day-low {
  width: 2.4em;
  text-align: right;
  color: @OSV@;
}
.material-weather-day-high {
  width: 2.4em;
  font-weight: bold;
  color: @OS@;
}
.material-weather-range {
  height: 4px;
  border-radius: 999px;
  background-color: st-transparentize(@OS@, 0.88);
}
.material-weather-range-fill {
  height: 4px;
  border-radius: 999px;
  background-color: @P@;
}
.material-weather-credit {
  font-size: 0.75em;
  color: @OSV@;
}

/* Lock and login screens: no islands */
#panel.unlock-screen, #panel.login-screen,
#panel.unlock-screen #panelLeft, #panel.unlock-screen #panelCenter, #panel.unlock-screen #panelRight,
#panel.login-screen #panelLeft, #panel.login-screen #panelCenter, #panel.login-screen #panelRight {
  background-color: transparent;
  background-gradient-direction: none;
}

/* Bar buttons with less side padding (GNOME: 12 px) */
#panel .panel-button {
  -natural-hpadding: 8px;
  -minimum-hpadding: 4px;
}
/* Status Tray (pinned icons): keep its 2 px, which the rule above, more specific than its
   stylesheet, would override (icons too far apart) */
#panel .panel-button.status-tray-button {
  -natural-hpadding: 2px;
  -minimum-hpadding: 2px;
}

/* M3 state layers: hover 8 %, press 12 %, open menu in secondary_container */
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

/* Clock as a primary_container chip.
   GNOME draws the pill on the .clock label (the button background is forced to none),
   so the chip goes on .clock and the button loses its margin to put the chip against the island edge. */
#panel .panel-button.clock-display {
  -natural-hpadding: 0;
  -minimum-hpadding: 0;
}
#panel .panel-button.clock-display .clock {
  background-color: @PC@;
  color: @OPC@;
  box-shadow: none;
  margin: 4px 2px;
  border-radius: 999px;
}
/* Its states in the chip's color: an inset shadow would stay inside GNOME's transparent 3 px border
   of .clock and show as a smaller pill in the chip */
#panel .panel-button.clock-display:hover .clock, #panel .panel-button.clock-display:focus .clock {
  background-color: st-mix(@OPC@, @PC@, 8%);
  box-shadow: none;
}
#panel .panel-button.clock-display:checked .clock, #panel .panel-button.clock-display:active .clock,
#panel .panel-button.clock-display:active .clock:hover, #panel .panel-button.clock-display:checked .clock:hover {
  background-color: st-mix(@OPC@, @PC@, 12%);
  box-shadow: none;
}

/* Other buttons of the center island (weather…) as secondary_container chips,
   with the same 4 px inset as the clock: both ends of the island are symmetric.
   (The clock button background is forced to none by GNOME, so it is not touched.) */
#panel #panelCenter .panel-button {
  background-color: @SEC@;
  color: @OSEC@;
  margin: 4px 2px;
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

/* The clock keeps its own chip (on .clock): no margin or padding on its button */
#panel #panelCenter .panel-button.clock-display {
  margin: 0;
  -natural-hpadding: 0;
  -minimum-hpadding: 0;
}
/* …nor the chip states of the island's buttons: hovered or open, its button would draw a second
   pill of its own size over the clock's chip (its state layer is on .clock, above) */
#panel #panelCenter .panel-button.clock-display:hover, #panel #panelCenter .panel-button.clock-display:focus,
#panel #panelCenter .panel-button.clock-display:active, #panel #panelCenter .panel-button.clock-display:checked {
  background-color: transparent;
  box-shadow: none;
}

/* Left island harmonized: buttons as secondary_container chips (4 px inset),
   except ArcMenu (its round icon is the chip) and Activities (workspace dots). */
#panel #panelLeft .panel-button {
  background-color: @SEC@;
  color: @OSEC@;
  margin: 4px 2px;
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
/* ArcMenu: round icon 4 px from the edge, like at the top and bottom */
#panel #panelLeft .panel-button.arcmenu-panel-menu {
  background-color: transparent;
  color: @OS@;
  margin: 0;
  border-width: 0;
  -natural-hpadding: 2px;
  -minimum-hpadding: 2px;
}
#panel #panelLeft .panel-button.arcmenu-panel-menu:checked {
  background-color: @SEC@;
}
/* Activities (if shown): stays transparent with its dots */
#panel #panelLeft .panel-button#panelActivities {
  background-color: transparent;
  color: @OS@;
  margin: 0;
}
#panel #panelLeft .panel-button#panelActivities:checked {
  background-color: @SEC@;
}

/* Workspace dots: active in primary (elongated pill), others as tonal dots */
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

/* Battery (panel.js): a bar drawn by the extension (`color` = level, -track-color) and the
   percentage on its right; level in on_surface, primary while charging, error when low */
.material-battery-box {
  spacing: 6px;
}
.material-battery-bar {
  width: 40px;
  height: 12px;
  color: @OS@;
  -track-color: st-transparentize(@OS@, 0.8);
}
.material-battery-bar.charging {
  color: @P@;
}
.material-battery-bar.low {
  color: @ERR@;
}
.material-battery-label {
  font-weight: 600;
  font-feature-settings: "tnum";
}

/* ===== Material You menus and OSD (same family as the quick settings) =====
   Menus: surface_container surface (translucent tint over the Blur my Shell blur), 20 px corners
   like the Blur my Shell menu radius, rounded items with M3 state layers, submenus in
   surface_container_highest. Placed before the other blocks: quick settings and the clock menu,
   more specific, keep their own style. */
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
/* Item whose submenu is open: tonal header, attached to the submenu */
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

/* OSD (volume, brightness…) and workspace switcher: surface_container_high pill,
   thick primary gauge on secondary_container. With Blur my Shell, translucent tint; its imposed
   18 px radius (2 classes) is beaten by adding the actor type. */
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

/* ===== More compact clock menu ===== */
/* Narrower notification column */
.message-list {
  width: 22em;
}
/* Calendar days like the M3 date picker (smaller) */
.calendar .calendar-day {
  height: 2.35em;
  width: 2.35em;
  margin: 1px;
}
.calendar .calendar-day-heading {
  /* no fixed size on a St.Label (the text sticks to the top left):
     the column takes the width of the days, the padding gives the height */
  margin: 1px;
  padding: 0.55em 0;
  text-align: center;
}
/* Calendar text like the M3 date picker */
/* Header: small label + large, well-contrasted title */
.datemenu-today-button .day-label {
  color: @OSV@;
  font-weight: normal;
  font-size: 0.95em;
}
.datemenu-today-button .date-label {
  color: @OS@;
  font-weight: 500;
  font-size: 1.6em;
}
/* Weekdays: plain text, no boxes (GNOME marks them insensitive, hence :insensitive) */
.calendar .calendar-day-heading, .calendar .calendar-day-heading:insensitive {
  background-color: transparent;
  color: @OSV@;
  font-weight: normal;
  box-shadow: none;
}
/* Days: normal text without background, state layer on hover, today in primary */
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

/* Slightly larger calendar text (the em-sized boxes follow) */
.calendar .calendar-day, .calendar .calendar-day-heading {
  font-size: 1.06em;
}
.calendar .calendar-month-label {
  font-size: 1.05em;
  font-weight: 500;
}

/* Tighter, M3-rounded Today / Clocks / Weather cards */
.events-button, .world-clocks-button, .weather-button {
  padding: 0.6em 0.75em;
  margin: 2px 4px;
}
.datemenu-calendar-column {
  spacing: 4px;
}

/* ===== Material You clock menu and notifications (same family as the quick settings) =====
   surface_container surface (translucent tint over the Blur my Shell blur), cards and
   notifications in rounded surface_container_highest, tonal Clear button, matching banners.
   20 px menu corners: the Blur my Shell menu radius, so that blur and background match. */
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

/* Today / Clocks / Weather cards: M3 filled cards, no outline */
.events-button, .world-clocks-button, .weather-button {
  background-color: st-transparentize(@SCH@, 0.1) !important;
  color: @OS@ !important;
  border-radius: 20px;
  border-width: 0;
}
.events-button, .world-clocks-button, .weather-button,
.events-button:focus, .world-clocks-button:focus, .weather-button:focus {
  box-shadow: none !important;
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
  font-weight: 500;
}
.message-list .message-list-placeholder { font-weight: 500; }
.datemenu-today-button:hover { background-color: st-transparentize(@OS@, 0.92); }

/* Notifications in the list: stacked cards, the stack below one tone lower */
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

/* Notification content (list and banners) */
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

/* Clear button: M3 tonal button */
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

/* Notification banners (at the top of the screen) */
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

/* ===== Material You dock (Material GNOME extension): floating ChromeOS shelf ===== */
/* The container reserves the space; the margin lets the bar float like the top islands.
   The icon size comes from the extension settings: the bar follows (icon + 2 × 6 + 2 × 6). */
#materialDock {
  padding: 6px 8px 8px 8px;
}
.material-dock {
  padding: 6px;
  background-color: @SC@;
  background-gradient-direction: vertical;
  background-gradient-start: @SC@;
  background-gradient-end: @SC@;
  border-radius: 999px;
}
.material-dock-apps {
  spacing: 6px;
}
/* Too many apps: the row scrolls (with the pointer), its cut ends fade */
.material-dock-scroll {
  -st-hfade-offset: 32px;
}
/* Launcher: ring in a round button, filled when the app grid (or ArcMenu) is open. ArcMenu's own
   button takes the launcher's place and classes. Sizes are set by dock.js (an app icon's size) */
.material-dock-launcher {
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
/* ArcMenu opened from the dock: the same gap above the dock as below it */
.popup-menu.panel-menu.material-dock-arcmenu {
  margin-bottom: 4px;
}
/* App icons: round, M3 state layers */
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
/* Running app: small line under the icon, longer and in primary for the active app */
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
/* Quick settings in the dock: chip on the right, like the ChromeOS status area, joined to the
   notifications' bell as one pill cut in two (2 px apart; the extension sets the corners), filled
   in primary (contrast with the bar).
   Outside #panel the buttons lose the bar styles: give them back. */
.material-dock-status {
  spacing: 2px;
}
.material-dock .panel-button {
  -natural-hpadding: 14px;
  -minimum-hpadding: 8px;
  border-radius: 999px;
  background-color: @P@;
  background-gradient-direction: vertical;
  background-gradient-start: @P@;
  background-gradient-end: @P@;
  color: @OP@;
  font-weight: bold;
  transition-duration: 150ms;
}
.material-dock .panel-button:hover, .material-dock .panel-button:focus {
  box-shadow: inset 0 0 0 100px st-transparentize(@OP@, 0.92);
}
.material-dock .panel-button:active {
  box-shadow: inset 0 0 0 100px st-transparentize(@OP@, 0.88);
}
.material-dock .panel-button:checked {
  background-color: @PC@;
  background-gradient-start: @PC@;
  background-gradient-end: @PC@;
  color: @OPC@;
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
.material-notifications-count {
  margin: 0 3px 0 1px;
}
/* The notification list in the bell's menu (taken out of the clock menu): on its own, so no
   border on the side where the calendar was, and a height of its own */
.material-notifications-popover .message-list {
  border-width: 0;
  min-height: 12em;
  max-height: 32em;
}
/* Height, text size and padding come from the extension (the chip follows the dock size);
   the icons are in em to follow the text */
/* Drag and drop: slot where the icon will land, the size of an icon */
.material-dock-placeholder {
  border-radius: 999px;
  background-color: st-transparentize(@OS@, 0.88);
}
/* Window previews on hover */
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
/* App without windows: just its name, as a tooltip */
.material-dock-preview.material-dock-preview-name-only {
  background-color: @SCH@;
  border-radius: 10px;
  padding: 6px 12px;
}
.material-dock-preview-name {
  color: @OS@;
}
/* ===== Tiling (Material GNOME extension) ===== */
/* Where the dragged window will land: a see-through island outlined in primary, with the
   windows' rounding (readable on light and dark wallpapers alike) */
.material-tile-preview {
  background-color: st-transparentize(@SC@, 0.45);
  border: 2px solid @P@;
  border-radius: 16px;
}
/* Tab under the center island while a window is dragged: the layout picker is there */
.material-layout-tab {
  background-color: @SC@;
  border-radius: 999px;
  padding: 11px 44px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.25);
}
.material-layout-tab-grip {
  width: 40px;
  height: 6px;
  border-radius: 3px;
  background-color: @OSV@;
}
/* Layout picker: an island that slides out from under the center island. Concentric corners:
   picker 24 = layout 14 + padding 10, layout 14 = zone 8 + gap 6 (gap set by tiling.js) */
.material-layout-picker {
  background-color: @SC@;
  border-radius: 24px;
  padding: 10px;
  spacing: 10px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
}
.material-layout {
  background-color: @SCHG@;
  border-radius: 14px;
}
.material-layout-zone {
  background-color: @SEC@;
  border-radius: 8px;
  transition-duration: 100ms;
}
.material-layout-zone:checked {
  background-color: @P@;
}
/* Snap assist: the free space, with the other windows to fill it (sizes match tiling.js) */
.material-snap-assist {
  background-color: st-transparentize(@SC@, 0.08);
  border: 2px solid @P@;
  border-radius: 16px;
  padding: 16px;
}
.material-snap-assist-grid, .material-snap-assist-row {
  spacing: 8px;
}
.material-snap-assist-item {
  border-radius: 16px;
  padding: 4px 8px 8px 8px;
  color: @OS@;
  transition-duration: 150ms;
}
.material-snap-assist-item:hover {
  background-color: st-transparentize(@OS@, 0.92);
}
.material-snap-assist-item:focus {
  background-color: st-transparentize(@OS@, 0.88);
}
.material-snap-assist-item:active {
  background-color: st-transparentize(@OS@, 0.84);
}
.material-snap-assist-header {
  spacing: 6px;
  padding-bottom: 6px;
}
.material-snap-assist-title {
  font-size: 0.9em;
  font-weight: 500;
}
/* ===== Dialogs and other surfaces under Blur my Shell =====
   Without these rules, its dark veil (rgba(30,30,33,0.5)) stays behind, including in the light style:
   dark text on a dark background (end session, password…). Translucent surface_container_high tint. */
.modal-dialog, .run-dialog, .clipboard-dialog { color: @OS@; }
/* M3 dialog: surface_container_high, 28 px corners, headline in regular weight and text aligned
   left, supporting text in on_surface_variant; pill buttons, tonal, the default one filled */
.modal-dialog {
  background-color: @SCHG@;
  border-radius: 28px;
  border-width: 0;
  padding: 24px;
}
.message-dialog-content .message-dialog-title {
  font-weight: 400;
  font-size: 1.6em;
  text-align: left;
}
.message-dialog-content .message-dialog-title.lightweight { font-weight: 400; }
.message-dialog-content .message-dialog-description {
  color: @OSV@;
  text-align: left;
}
.modal-dialog .modal-dialog-button-box { spacing: 8px; }
.modal-dialog .modal-dialog-button-box .modal-dialog-button {
  border-radius: 999px;
  padding: 10px 24px;
  font-weight: 500;
  background-color: @SEC@;
  color: @OSEC@;
  box-shadow: none !important;
}
.modal-dialog .modal-dialog-button-box .modal-dialog-button:hover {
  background-color: st-mix(@OSEC@, @SEC@, 8%);
  color: @OSEC@;
}
.modal-dialog .modal-dialog-button-box .modal-dialog-button:active {
  background-color: st-mix(@OSEC@, @SEC@, 12%);
  color: @OSEC@;
}
.modal-dialog .modal-dialog-button-box .modal-dialog-button:default {
  background-color: @P@;
  color: @OP@;
}
.modal-dialog .modal-dialog-button-box .modal-dialog-button:default:hover { background-color: st-mix(@OP@, @P@, 8%); }
.modal-dialog .modal-dialog-button-box .modal-dialog-button:default:active { background-color: st-mix(@OP@, @P@, 12%); }
/* Keyboard focus: the M3 focus ring, outside the button */
.modal-dialog .modal-dialog-button-box .modal-dialog-button:focus {
  box-shadow: 0 0 0 3px st-transparentize(@P@, 0.4) !important;
}
.modal-dialog .modal-dialog-button-box .modal-dialog-button:insensitive {
  background-color: st-transparentize(@OS@, 0.9);
  color: st-transparentize(@OS@, 0.62);
}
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
  background-color: st-transparentize(@SCHG@, 0.12) !important;
  border-width: 0;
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

/* ===== Material You Alt+Tab (extension): large thumbnails ===== */
/* Radius and padding come from the extension settings (inline style) */
/* Alt+Tab (Material GNOME extension): the windows as a deck of cards over the blurred, dimmed
   desktop (switcher.js), the front window's icon and title in a chip under it */
.switcher-popup.material-switcher-popup {
  background-color: transparent;
  padding: 0;
}
.material-switcher.switcher-list {
  background-color: transparent;
  box-shadow: none;
  border-radius: 0;
  padding: 0;
}
.material-switcher-card {
  border-radius: 16px;  /* CARD_RADIUS in switcher.js, which cuts the thumbnail's corners */
  box-shadow: 0 10px 36px rgba(0, 0, 0, 0.5);
}
.material-switcher-label {
  background-color: @SCHG@;
  color: @OS@;
  border-radius: 999px;
  padding: 8px 20px 8px 12px;
  spacing: 10px;
}
.material-switcher-title {
  font-size: 1em;
  font-weight: 500;
}

/* ===== Material You quick settings (in the spirit of Android 14-16) =====
   On a surface background (contrast), off tiles as opaque surface_container_highest pills, on tiles
   in primary with less round corners (like Android 16), thick pill sliders, top buttons as tonal
   circles.
   With Blur my Shell (menu blur): its blur is kept, tinted by the Material surface instead of
   its grey veil; its rules (2 classes, !important) are beaten by more specific ones. */
.quick-settings {
  padding: 16px;
  border-radius: 24px;
  background-color: @S@;
}
.bms-popup-surface-dark .popup-menu-content.quick-settings,
.bms-popup-surface-light .popup-menu-content.quick-settings,
.bms-popup-surface-transparent .popup-menu-content.quick-settings,
.bms-popup-background-dark .popup-menu-content.quick-settings,
.bms-popup-background-light .popup-menu-content.quick-settings {
  background-color: st-transparentize(@S@, 0.25) !important;
  border-color: st-transparentize(@OS@, 0.94);
}
.quick-settings-grid {
  spacing-rows: 10px;
  spacing-columns: 10px;
}

/* Tiles */
.quick-toggle, .quick-toggle-has-menu {
  min-height: 3.6em;
}
.quick-toggle {
  background-color: @SCH@ !important;
  color: @OS@ !important;
  transition-duration: 150ms;
}
.quick-toggle:hover { background-color: st-mix(@OS@, @SCH@, 8%) !important; }
.quick-toggle:active { background-color: st-mix(@OS@, @SCH@, 12%) !important; }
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
.quick-toggle .quick-toggle-title { font-weight: 500; }
.quick-toggle .quick-toggle-subtitle { color: @OSV@; }
.quick-toggle:checked .quick-toggle-subtitle { color: st-transparentize(@OP@, 0.2); }
.quick-toggle .quick-toggle-icon { icon-size: 1.2em; }

/* Tile with a menu: both halves follow the tile shape */
.quick-toggle-has-menu .quick-toggle-menu-button {
  background-color: @SCH@ !important;
  color: @OS@ !important;
}
.quick-toggle-has-menu .quick-toggle-menu-button:hover { background-color: st-mix(@OS@, @SCH@, 8%) !important; }
.quick-toggle-has-menu .quick-toggle-menu-button:active { background-color: st-mix(@OS@, @SCH@, 12%) !important; }
.quick-toggle-has-menu .quick-toggle-menu-button:checked {
  background-color: @P@ !important;
  color: @OP@ !important;
}
.quick-toggle-has-menu .quick-toggle-menu-button:checked:hover { background-color: st-mix(@OP@, @P@, 8%) !important; }
.quick-toggle-has-menu .quick-toggle-menu-button:checked:active { background-color: st-mix(@OP@, @P@, 12%) !important; }
.quick-toggle-has-menu .quick-toggle:ltr { border-radius: 1.8em 6px 6px 1.8em; }
.quick-toggle-has-menu .quick-toggle:rtl { border-radius: 6px 1.8em 1.8em 6px; }
.quick-toggle-has-menu .quick-toggle-menu-button:ltr { border-radius: 6px 1.8em 1.8em 6px; }
.quick-toggle-has-menu .quick-toggle-menu-button:rtl { border-radius: 1.8em 6px 6px 1.8em; }
.quick-toggle-has-menu:checked .quick-toggle:ltr { border-radius: 20px 6px 6px 20px; }
.quick-toggle-has-menu:checked .quick-toggle:rtl { border-radius: 6px 20px 20px 6px; }
.quick-toggle-has-menu .quick-toggle:ltr:last-child,
.quick-toggle-has-menu .quick-toggle:rtl:last-child { border-radius: 1.8em; }
.quick-toggle-has-menu:checked .quick-toggle:ltr:last-child,
.quick-toggle-has-menu:checked .quick-toggle:rtl:last-child { border-radius: 20px; }
.quick-toggle-has-menu:checked .quick-toggle-menu-button:ltr { border-radius: 6px 20px 20px 6px; }
.quick-toggle-has-menu:checked .quick-toggle-menu-button:rtl { border-radius: 20px 6px 6px 20px; }
/* M3 split button: the two halves 2 px apart (no line between them), small inner corners */
.quick-toggle-has-menu .quick-toggle-separator,
.quick-toggle-has-menu:checked .quick-toggle-separator {
  width: 2px;
  background-color: transparent;
}

/* Sliders: thick pill track, the handle ends the filled part */
.quick-settings .slider {
  -barlevel-height: 16px;
  -slider-handle-radius: 8px;
  -barlevel-background-color: st-transparentize(@SEC@, 0.15);
  -barlevel-active-background-color: @P@;
  color: @P@;
}
.quick-settings .slider:hover { color: @P@; }
.quick-slider .icon-button { color: @OSV@; }

/* Top buttons (battery, screenshot, settings, lock, power) as tonal circles */
.quick-settings-system-item .icon-button,
.quick-settings-system-item .power-item {
  background-color: @SCH@ !important;
  color: @OS@ !important;
  border-radius: 999px;
}
.quick-settings-system-item .icon-button:hover { background-color: st-mix(@OS@, @SCH@, 8%) !important; }
.quick-settings-system-item .icon-button:active { background-color: st-mix(@OS@, @SCH@, 12%) !important; }
.quick-settings-system-item .power-item { padding-left: 14px; padding-right: 14px; }

/* Submenus (Wi-Fi, Bluetooth…): a plain M3 card (no outline), pill items, medium title. They are
   not inside .quick-settings (GNOME draws them on a layer of their own) */
.quick-toggle-menu-container .quick-toggle-menu {
  background-color: @SCH@;
  border-radius: 28px;
  border-width: 0;
  box-shadow: none;
}
.quick-toggle-menu .header .title { font-weight: 500; }
.quick-toggle-menu .popup-menu-item { border-radius: 999px; }
.bms-popup-surface-dark .quick-toggle-menu-container .quick-toggle-menu,
.bms-popup-surface-light .quick-toggle-menu-container .quick-toggle-menu,
.bms-popup-surface-transparent .quick-toggle-menu-container .quick-toggle-menu,
.bms-popup-background-dark .quick-toggle-menu-container .quick-toggle-menu,
.bms-popup-background-light .quick-toggle-menu-container .quick-toggle-menu {
  background-color: @SCH@ !important;
  border-width: 0;
  box-shadow: none;
}
.quick-toggle-menu .header .icon { background-color: @S@; }
.quick-toggle-menu .header .icon.active { background-color: @P@; color: @OP@; }

/* ===== Login screen (GDM) and lock screen: M3 ===== */
/* Text stays light on the darkened wallpaper (GNOME's choice, in both styles); the controls are M3 */
/* Status island on the right (the left one is empty there, the clock is already a pill) */
#panel.login-screen #panelRight, #panel.unlock-screen #panelRight {
  background-color: st-transparentize(@SCHG@, 0.2);
  background-gradient-direction: vertical;
  background-gradient-start: st-transparentize(@SCHG@, 0.2);
  background-gradient-end: st-transparentize(@SCHG@, 0.2);
  color: @OS@;
}
#panel.login-screen #panelRight .panel-button, #panel.unlock-screen #panelRight .panel-button { color: @OS@; }
/* User list: one card per account */
.login-dialog-user-list-view .login-dialog-user-list { spacing: 12px; }
.login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item {
  background-color: st-transparentize(@SCHG@, 0.15);
  color: @OS@;
  border-radius: 28px;
  padding: 12px 24px 12px 12px;
  border: none;
  box-shadow: none;
}
.login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:hover {
  background-color: st-transparentize(@SCH@, 0.05);
}
.login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:focus,
.login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:selected {
  background-color: st-transparentize(@SCH@, 0.05);
  box-shadow: inset 0 0 0 2px @P@ !important;
}
.login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item .user-widget-label { color: @OS@; font-weight: 500; }
.login-dialog-user-list-item .login-dialog-timed-login-indicator { background-color: @P@; }
/* Account already logged in: primary ring around the avatar (GNOME also tints a square behind the icon) */
.login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:logged-in .user-icon { border-color: @P@; }
.login-dialog-user-list-view .login-dialog-user-list .login-dialog-user-list-item:logged-in .user-icon StIcon { background-color: transparent; }
/* "Not listed?": tonal pill */
.login-dialog-not-listed-button {
  background-color: st-transparentize(@SCHG@, 0.15);
  color: @OS@;
  border-radius: 999px;
  padding: 10px 20px;
  margin-top: 12px;
  border: none;
  box-shadow: none;
}
.login-dialog-not-listed-button .login-dialog-not-listed-label { color: @OS@; font-weight: 500; }
.login-dialog-not-listed-button:hover, .login-dialog-not-listed-button:focus {
  background-color: st-transparentize(@SCH@, 0.05);
}
/* Avatar and name above the password */
.login-dialog .user-widget .user-icon, .unlock-dialog .user-widget .user-icon { background-color: @SEC@; color: @OSEC@; }
.login-dialog .user-widget .user-icon StIcon, .unlock-dialog .user-widget .user-icon StIcon { color: @OSEC@; }
.login-dialog .user-widget.vertical .user-widget-label,
.unlock-dialog .user-widget.vertical .user-widget-label { font-weight: 500; }
/* Password: filled pill field, primary outline when focused */
.login-dialog .login-dialog-prompt-entry, .unlock-dialog .login-dialog-prompt-entry {
  background-color: @SCH@;
  color: @OS@;
  border-radius: 999px;
  padding: 12px 20px;
  border: 2px solid transparent;
  box-shadow: none;
  caret-color: @P@;
  selection-background-color: @P@;
  selected-color: @OP@;
}
.login-dialog .login-dialog-prompt-entry:hover, .unlock-dialog .login-dialog-prompt-entry:hover {
  background-color: @SCH@;
  border-color: st-transparentize(@OS@, 0.7);
}
.login-dialog .login-dialog-prompt-entry:focus, .unlock-dialog .login-dialog-prompt-entry:focus {
  background-color: @SCH@;
  border-color: @P@;
  box-shadow: none;
}
.login-dialog .login-dialog-prompt-entry StLabel.hint-text,
.unlock-dialog .login-dialog-prompt-entry StLabel.hint-text { color: @OSV@; }
.login-dialog .login-dialog-prompt-entry StIcon, .unlock-dialog .login-dialog-prompt-entry StIcon { color: @OSV@; }
/* Round buttons (back, switch user, session, accessibility): tonal circles */
.login-dialog-button.cancel-button, .login-dialog-button.switch-user-button, .login-dialog-button.a11y-button,
.login-dialog-button.login-dialog-session-list-button, .login-dialog-button.login-dialog-auth-menu-button {
  background-color: st-transparentize(@SCHG@, 0.15);
  color: @OS@;
  border: none;
  box-shadow: none;
}
.login-dialog-button.cancel-button:hover, .login-dialog-button.switch-user-button:hover,
.login-dialog-button.a11y-button:hover, .login-dialog-button.login-dialog-session-list-button:hover,
.login-dialog-button.login-dialog-auth-menu-button:hover,
.login-dialog-button.cancel-button:focus, .login-dialog-button.switch-user-button:focus,
.login-dialog-button.a11y-button:focus, .login-dialog-button.login-dialog-session-list-button:focus,
.login-dialog-button.login-dialog-auth-menu-button:focus {
  background-color: @SCH@;
}
/* Next arrow inside the field: primary */
.login-dialog-button.next-button StIcon { color: @P@; }
/* The login screen's own interface (gdm extension): a big clock beside a card. Light text on the
   darkened wallpaper, tinted with the primary color; the card in the theme's surface. */
.material-login-clock { spacing: 0; }
.material-login-clock-hours, .material-login-clock-minutes {
  font-size: 128px;
  font-weight: 300;
  font-feature-settings: "tnum";
  text-shadow: 0 2px 16px rgba(0, 0, 0, 0.25);
}
.material-login-clock-hours { color: st-mix(@P@, #ffffff, 45%); }
.material-login-clock-minutes { color: st-mix(@P@, #ffffff, 12%); }
.material-login-clock-date {
  font-size: 1.5em;
  font-weight: 500;
  color: #ffffff;
  margin-top: 8px;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.3);
}
.login-dialog.material-login .login-dialog-prompt-layout,
.login-dialog.material-login .login-dialog-user-selection-box {
  background-color: st-transparentize(@SC@, 0.06);
  color: @OS@;
  border-radius: 32px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.18);
}
.login-dialog.material-login .login-dialog-prompt-layout {
  width: 24em;
  padding: 32px 32px 8px 32px;
}
.login-dialog.material-login .login-dialog-user-selection-box {
  padding: 20px;
}
.login-dialog.material-login .login-dialog-user-list-view { width: 22em; }
.login-dialog.material-login .login-dialog-not-listed-button { margin-top: 8px; }
/* In the card: a smaller avatar, the name in the card's text color */
.login-dialog.material-login .user-widget.vertical .user-icon { icon-size: 112px; }
.login-dialog.material-login .user-widget.vertical .user-icon StIcon { padding: 22px; }
.login-dialog.material-login .user-widget.vertical .user-widget-label {
  color: @OS@;
  font-size: 1.4em;
}
.login-dialog.material-login .login-dialog-prompt-entry { background-color: @SCH@; }
.login-dialog.material-login .login-dialog-message,
.login-dialog.material-login .login-dialog-message-hint { color: @OSV@; }
.login-dialog.material-login .login-dialog-message-warning,
.login-dialog.material-login .caps-lock-warning-label { color: @ERR@; }
/* Messages under the field */
.login-dialog .login-dialog-message-warning, .unlock-dialog .login-dialog-message-warning,
.login-dialog .caps-lock-warning-label, .unlock-dialog .caps-lock-warning-label { color: @PC@; }

/* App name tooltip: M3 tooltip */
.dash-label {
  background-color: @SCH@;
  color: @OS@;
  border-radius: 10px;
  padding: 6px 12px;
  border: none;
  box-shadow: none;
}
"""
ROLES = {"S": "surface", "SCH": "surface_container_highest", "OV": "outline_variant", "OUT": "outline", "OP": "on_primary", "SC": "surface_container", "SCHG": "surface_container_high", "OS": "on_surface", "OSV": "on_surface_variant", "P": "primary",
         "PC": "primary_container", "OPC": "on_primary_container",
         "SEC": "secondary_container", "OSEC": "on_secondary_container", "ERR": "error"}

# Privacy chip: Google's green (tone 80 on tone 20 in the dark style, tone 40 on white in the light one)
PRIVACY = {"dark": {"PRIV": "#6dd58c", "OPRIV": "#00391a"}, "light": {"PRIV": "#146c2e", "OPRIV": "#ffffff"}}

def build(variant):
    css = extract(variant)
    css = css.replace("-st-accent-fg-color", color("on_primary", variant)).replace("-st-accent-color", color("primary", variant))
    for hexa, role in MAPPINGS[variant].items():
        role, colors = role if isinstance(role, tuple) else (role, variant)
        css = re.sub(re.escape(hexa) + r"\b", color(role, colors), css, flags=re.I)
    css = re.sub(r"(#panel \{\s*background-color: )#000000;", r"\g<1>" + color("surface", variant) + ";", css)
    extra = EXTRA
    for key, value in PRIVACY[variant].items():
        extra = extra.replace("@%s@" % key, value)
    for key, role in ROLES.items():
        extra = extra.replace("@%s@" % key, color(role, variant))
    return ("/* Material You for GNOME Shell (%s) — rebuilt from the installed GNOME default theme */\n"
            % variant) + css + extra, bms_rules(extra, variant)


def bms_rules(extra, variant):
    """Rules of EXTRA aimed at Blur my Shell (selectors with .bms-), reduced to those selectors."""
    out = []
    text = re.sub(r"/\*.*?\*/", "", extra, flags=re.S)
    text = re.sub(r"\{\{(.*?)\}\}", "\x00\\1\x01", text)  # matugen's {{…}} would get in the way of the braces
    for selectors, body in re.findall(r"([^{}]+)\{([^{}]*)\}", text):
        keep = []
        for sel in (s.strip() for s in selectors.split(",") if "bms-" in s):
            # #uiGroup (where Blur my Shell puts its style classes): an id beats all of its rules
            # whatever the loading order of the extensions
            root = "#uiGroup.material-%s" % variant
            if sel.startswith((".bms-popup-surface-", ".bms-popup-background-")):
                keep.append(root + sel)
            keep.append(root + " " + sel)
        if keep:
            body = body.replace("\x00", "{{").replace("\x01", "}}")
            out.append(",\n".join(keep) + " {" + body + "}")
    return "\n/* ----- %s style ----- */\n" % variant + "\n".join(out) + "\n"

base = dst[:-len(".css")] if dst.endswith(".css") else dst
bms = "/* Material GNOME: takes precedence over Blur my Shell (loaded as an extension stylesheet) */\n"
for variant in ("dark", "light"):
    theme, rules = build(variant)
    open("%s-%s.css" % (base, variant), "w").write(theme)
    bms += rules
open("%s-bms.css" % base, "w").write(bms)
