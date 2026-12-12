# Material GNOME

Thème Material You (Material 3) dynamique pour GNOME 51 : les couleurs sont tirées du fond d'écran par
[matugen](https://github.com/InioX/matugen) et appliquées au shell, aux applis GTK4/libadwaita et GTK3,
aux icônes Tela-circle (teintées avec la couleur primary) et au terminal Ptyxis.

## Installation

```sh
./install.sh                  # installe ou met à jour (relançable)
./install.sh --desinstaller   # désinstalle (-y : sans confirmation)
```

Le script remplace les fichiers installés par des liens symboliques vers ce dépôt : il suffit de modifier
le dépôt, puis de relancer `material-you-gnome` (ou de changer de fond d'écran). Il vérifie les
dépendances, et note avant la première installation les réglages que le thème change (thème GTK3,
icônes, accent, palette Ptyxis, `gtk-4.0/gtk.css`, `gtk-3.0/settings.ini`) dans
`~/.local/state/material-you-gnome/`.

La désinstallation arrête le service, désactive et retire l'extension, remet ces réglages tels qu'ils
étaient (ou ceux par défaut de GNOME pour une installation faite avant ce relevé), remet les fichiers
gardés en `.bak-<date>`, et retire thèmes, icônes teintées, palette et cache générés. Le dépôt n'est pas
touché.

Dépendances : `matugen`, `magick` (ImageMagick), `python3`, `adw-gtk3`, `git`
(install.sh télécharge Tela-circle, figé sur une version relue). Pas de Dash to Dock : Material GNOME
fournit son propre dock, et les deux se marcheraient dessus.

## Fonds d'écran

`wallpapers/` : sept fonds « verre » faits pour ce thème, en JPEG XL comme ceux de GNOME (`-l`/`-d` :
paires clair/sombre, GNOME bascule tout seul avec le style). install.sh les met dans Paramètres >
Apparence (`~/.local/share/gnome-background-properties/material-gnome.xml`, depuis
`material-gnome.xml.in`). Fond par défaut : « Verre — pilule », choisi à la première installation (l'ancien
fond est noté et remis à la désinstallation). Chacun donne sa palette : corail (bouton, formes), lavande (pilule), vert
(vague 2), turquoise (verre vert), rose (vague 1), bleu (vague 3).

## Contenu

| Dépôt | Installé dans | Rôle |
|---|---|---|
| `bin/material-you-gnome` | `~/.local/bin/` | Fond d'écran → matugen → post.py → recharge le shell et les applis. `--watch` suit les changements. |
| `lib/build-shell-template.py` | `~/.local/share/material-you-gnome/` | Construit les modèles du shell, clair et sombre, depuis les thèmes clair et sombre de GNOME, plus le CSS Material maison (bloc `EXTRA`). L'extension charge la variante du style choisi et en change dès qu'on change de style. |
| `lib/post.py` | idem | Accent GNOME, icônes Tela-circle teintées (`Material-You-Tela-<hex>`), palette Ptyxis, thème GTK3 en deux copies a/b (recharge à chaud). |
| `matugen/` | `~/.config/matugen/` | Configuration et modèles matugen (GTK4, GTK3, palette). |
| `systemd/material-you-gnome.service` | `~/.config/systemd/user/` | Lance `material-you-gnome --watch` avec la session. |
| `tools/` | — | Aperçus hors écran : thème GTK4 (galerie de widgets), shell et dock. |
| `extension/material-gnome@radinux.local` | `~/.local/share/gnome-shell/extensions/` | Trois modules indépendants : `panel.js` (barre du haut), `dock.js` (dock), `switcher.js` (Alt+Tab) ; réglages en trois onglets (`prefs.js`). |

Avec Blur my Shell, nos couleurs de menus sont dans `gnome-shell-bms.css` (deux styles, choisis par la classe
`material-light`/`material-dark` de `#uiGroup`) : l'extension la charge comme feuille d'extension, car St fait
passer les `!important` des extensions avant ceux du thème (le voile sombre de Blur my Shell restait sinon).

Fichiers générés, hors dépôt : `~/.config/matugen/templates/gnome-shell-{light,dark,bms}.css`, `~/.themes/Material-You`,
`~/.config/gtk-4.0/gtk.css`, `~/.local/share/themes/Material-You-GTK3-{a,b}`, `~/.cache/material-you`.

## Applis GTK4 / libadwaita

`matugen/templates/gtk.css` définit les rôles de couleur M3 (`--md-primary`, `--md-secondary-container`…)
pour le clair et le sombre, les branche sur les variables de libadwaita, puis redessine les composants :
boutons en pilule, bascules en secondary_container, interrupteurs M3, cases 18 px, curseurs à poignée en
barre, champs remplis, listes de préférences en segments séparés, barre latérale et onglets à indicateur
pilule, dialogues à coins de 28 px, info-bulles et toasts sur inverse_surface. Dans les vues partagées
(Fichiers, Paramètres…), la barre latérale et le contenu sont des cartes posées dans un cadre uni,
idée reprise du thème Magnetic (mise en page « liste-détail » M3).

Attention : GTK charge ce fichier avec la priorité « utilisateur », qui passe avant libadwaita quelle que
soit la spécificité. Une règle large écrase aussi les cas particuliers d'Adwaita, qu'il faut redonner
(voir les boutons liés et les champs numériques dans le modèle).

Aperçu sans toucher au bureau (mutter sans écran, dans une session D-Bus à part) :

```sh
tools/apercu-gtk4.sh            # → $XDG_RUNTIME_DIR/apercu-gtk4/{widgets,dialogue,volets}-{light,dark}.png
material-you-gnome              # puis appliquer pour de vrai
```

Les applis déjà ouvertes gardent l'ancien style jusqu'à leur redémarrage.

## Dock

Material GNOME ajoute un dock façon étagère ChromeOS, mais flottant (`dock.js`) : lanceur en anneau à
gauche (ouvre et ferme la grille d'applis), favoris puis applis ouvertes au centre, trait sous les applis
ouvertes (plus long, en primary, pour l'appli active). Sans masquage automatique, il réserve sa place :
les fenêtres maximisées s'arrêtent au-dessus. Il se cache en plein écran et, par défaut, dans la vue
d'ensemble (sans changer la place réservée). Le dash de la vue d'ensemble est masqué.

- Survol d'une icône : aperçus des fenêtres de l'espace de travail actif (clic pour y aller, croix pour
  fermer), ou le nom de l'appli si elle n'en a pas.
- Clic : lance l'appli, ou passe à sa fenêtre ; sur l'appli au premier plan, réduit sa fenêtre (ou passe
  à la suivante s'il y en a plusieurs). Ctrl+clic ou clic du milieu : nouvelle fenêtre.
- Clic droit : menu de l'appli (épingler/retirer des favoris, fenêtres, actions).
- Glisser-déposer : réordonne les favoris (un emplacement vide montre où l'icône tombera). Une appli
  ouverte non épinglée, ou une appli glissée depuis la grille, est épinglée là où on la lâche.

Aperçu sans toucher au bureau (GNOME Shell sans écran, D-Bus et réglages à part ; l'extension
`tools/test-shell@local` ouvre deux applis, puis avec un pointeur virtuel survole une icône, clique le lanceur et glisse des
icônes ; les favoris modifiés restent dans les réglages temporaires) :

```sh
tools/apercu-shell.sh           # → $XDG_RUNTIME_DIR/apercu-shell/{bureau,apercus,glisser,vue-ensemble,revele,reglages…}.png + *.txt
APERCU_SHELL_BLUR=1 tools/apercu-shell.sh   # pareil avec Blur my Shell et ses réglages de la session
```

Réglages (appli Extensions → Material GNOME, ou `gnome-extensions prefs material-gnome@radinux.local`),
appliqués tout de suite : afficher le dock, taille des icônes, masquage automatique (jamais, quand une
fenêtre le chevauche, toujours ; la bande du bas de l'écran le fait revenir), visible dans la vue
d'ensemble, réglages rapides dans le dock, applis ouvertes non épinglées, aperçus et leur délai, réduire l'appli active au clic, barre
du haut collée quand une fenêtre est maximisée. Schéma : `schemas/` (compilé par install.sh).
Mode « réglages rapides dans le dock » (idée et méthode reprises de Dash to Panel) : le bouton des
réglages rapides passe à droite du dock, en pastille tonale comme la zone d'état de ChromeOS, et son menu
s'ouvre au-dessus ; l'indicateur des bureaux prend sa place dans l'îlot droit (affiché même si ArcMenu
le cache). Super+S fait revenir le dock caché. Tout revient à sa place quand le mode ou le dock est coupé.
La pastille suit la taille du dock (hauteur d'une case d'icône, icônes et texte à l'échelle).

Apparence réglable : taille des icônes, marge autour de chaque icône, marge intérieure du dock, rayon des coins (60 = pilule).

## Thème du shell

Chargé par l'extension Material GNOME elle-même (plus par User Themes) : désactiver l'extension remet le
thème par défaut de GNOME, la réactiver remet Material You. Le CSS généré par matugen est relu dès qu'il
change. Écran verrouillé, le thème reste (GNOME y désactive les extensions).

## Réglages rapides, calendrier, notifications, menus et OSD

Style M3 façon Android 14-16 : tuiles éteintes en pilule surface_container_highest, allumées en primary
avec des coins moins ronds, curseurs épais en pilule, boutons du haut en cercles tonaux. Avec Blur my
Shell (flou des menus), son flou est gardé mais teinté par la surface Material au lieu de son voile gris.

Même famille pour le menu de l'horloge et les notifications : surface teintée sur le flou, cartes
Aujourd'hui / Horloges / Météo et notifications en surface_container_highest arrondies, bouton Effacer
tonal, bannières de notification translucides assorties.

Menus (menus des applis, de la barre, clic droit du dock) : même surface teintée, éléments arrondis avec
calques d'état, sous-menus tonaux. OSD (volume, luminosité) et sélecteur d'espaces de travail en pilule
surface_container_high, jauge épaisse primary ; le dock les remonte au-dessus de lui (translation, pour
ne pas écraser le rayon que Blur my Shell écrit dans leur style).

Le dock donne à chaque fenêtre la position de son icône (icon geometry de Mutter, comme Dash to Dock) :
la réduction de GNOME et Compiz alike magic lamp plongent dans la bonne icône, même dock masqué. Compiz alike magic
lamp visant le bord bas de l'écran (prévu pour un dock collé au bord), le dock remonte l'arrivée de son
effet au milieu de l'icône : la fenêtre disparaît dans l'icône au lieu de filer derrière le dock flottant.

## Alt+Tab

Material GNOME reprend Alt+Tab et Super+Tab (et la bascule entre fenêtres) : sélecteur de fenêtres à
grandes miniatures recadrées sur la fenêtre, icône et titre de l'appli, carte sélectionnée en
secondary_container (`switcher.js`). Clavier et souris comme chez GNOME : Tab / Maj+Tab, flèches, W pour
fermer, espace de travail actif seulement si `org.gnome.shell.window-switcher current-workspace-only`.
Réglages : activé (sinon le sélecteur d'applications de GNOME revient), rayon des coins, marge intérieure.

Le style (couleurs, arrondis, marges) reste dans le CSS du shell (`lib/build-shell-template.py`).

GNOME Shell ne recharge pas le code d'une extension déjà chargée : après une modification de
`extension/`, il faut se déconnecter puis se reconnecter.

## Modifier le CSS du shell

Le modèle du shell n'est reconstruit que lorsque la version de GNOME change. Après une modification de
`lib/build-shell-template.py` :

```sh
rm ~/.local/share/material-you-gnome/gnome-version && material-you-gnome
```

`docs/settings-backup.txt` garde les réglages d'avant le thème, pour revenir en arrière.
