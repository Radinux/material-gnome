# Material You prompt for fish (Material GNOME: linked by install.sh into conf.d, removed on
# uninstall). A pill in the palette's colors, cut in two in a git repository (like the weather and
# the clock in the top bar): the folder in primary_container, the branch in secondary_container,
# half a cell of the terminal's background (surface) between them; then the arrow in primary (error after a failed command); on the right, how
# long the last command took when it was long. lib/post.py writes the colors of the current style
# to ~/.cache/material-you/prompt.fish: each prompt reads it again only when it has changed (a
# builtin, no program started), so every open fish follows the wallpaper and the light/dark style.
# It takes the place of another prompt (Starship's, a theme's): defined again at the first prompt,
# after config.fish.
status is-interactive; or return

set -g __material_you_colors ~/.cache/material-you/prompt.fish
set -g __material_you_colors_time 0

function __material_you_load
    set -l time (path mtime $__material_you_colors 2>/dev/null; or echo 0)
    if test "$time" != "$__material_you_colors_time"
        set -g __material_you_colors_time $time
        test -r $__material_you_colors; and source $__material_you_colors
    end
end

# A color of the palette, or a terminal color until the palette is there
function __material_you_color -a role fallback
    set -l name material_you_$role
    if set -q $name
        echo $$name
    else
        echo $fallback
    end
end

# A part of the pill: its text, with a rounded end (Nerd Font half circle) on the left and/or right
function __material_you_part -a bg fg text left right
    if test "$left" = round
        set_color $bg
        echo -n \ue0b6
    end
    set_color -o -b $bg $fg
    echo -n " $text "
    set_color normal
    if test "$right" = round
        set_color $bg
        echo -n \ue0b4
        set_color normal
    end
end

# The cut: the left half of a cell in the first part's color, the right half in the background's
function __material_you_cut -a bg
    set_color -b $bg (__material_you_color surface black)
    echo -n ▐
    set_color normal
end

function __material_you_define_prompt
    function fish_prompt
        set -l last_status $status
        __material_you_load
        # A blank line between a command's output and the next prompt
        echo
        set -l branch (command git symbolic-ref --short HEAD 2>/dev/null; or command git rev-parse --short HEAD 2>/dev/null)
        set -l folder (__material_you_color primary_container green)
        if test -n "$branch"
            __material_you_part $folder (__material_you_color on_primary_container black) \
                \U000f024b' '(prompt_pwd) round square
            __material_you_cut $folder
            __material_you_part (__material_you_color secondary_container brblack) \
                (__material_you_color on_secondary_container white) \U000f062c" $branch" square round
        else
            __material_you_part $folder (__material_you_color on_primary_container black) \
                \U000f024b' '(prompt_pwd) round round
        end
        if test $last_status -eq 0
            set_color -o (__material_you_color primary green)
        else
            set_color -o (__material_you_color error red)
        end
        echo -n ' ❯ '
        set_color normal
    end

    # How long the last command took, from 3 s on
    function fish_right_prompt
        test "$CMD_DURATION" -ge 3000 2>/dev/null; or return
        set -l s (math -s0 $CMD_DURATION / 1000)
        set_color (__material_you_color on_surface_variant brblack)
        if test $s -ge 60
            printf '\U000f13ab %dm %02ds' (math -s0 $s / 60) (math $s % 60)
        else
            printf '\U000f13ab %ds' $s
        end
        set_color normal
    end
end

__material_you_define_prompt
# config.fish runs after conf.d (where Starship's prompt is usually set up): defined again at the
# first prompt
function __material_you_take_prompt --on-event fish_prompt
    functions -e __material_you_take_prompt
    __material_you_define_prompt
end
