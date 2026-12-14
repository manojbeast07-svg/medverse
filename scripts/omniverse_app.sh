#!/usr/bin/env bash
# The MedVerse XR Omniverse app is NVIDIA's kit-app-template (its own licence, so not in this
# repository) plus our own files, kept in omniverse-app/:
#   apps/medverse.editor.kit             the app
#   extensions/medverse.anatomy/         its MedVerse XR extension (panel, scene, RTX live link)
#
#   scripts/omniverse_app.sh install     clone the template at the version this was built on into
#                                        omniverse/ (if it is not there), add our files, register
#                                        the app, and build it
#   scripts/omniverse_app.sh export      copy our files from a working omniverse/ back into
#                                        omniverse-app/, to commit changes made there
set -euo pipefail
cd "$(dirname "$0")/.."

TEMPLATE_URL="https://github.com/NVIDIA-Omniverse/kit-app-template.git"
TEMPLATE_COMMIT="523bcd4" # "Promote 110.4.1 to production": Kit SDK 110.4.1
APP="medverse.editor.kit"
EXT="medverse.anatomy"

copy_ext() { # from to: the extension's files, without Python caches
  mkdir -p "$2"
  (cd "$1" && find . -type f ! -path "*/__pycache__/*" ! -name "*.pyc" -print0) |
    while IFS= read -r -d '' file; do install -D -m 0644 "$1/$file" "$2/$file"; done
}

case "${1:-}" in
  export)
    [ -d omniverse/source ] || { echo "No omniverse/ checkout to export from" >&2; exit 1; }
    rm -rf "omniverse-app/extensions/$EXT"
    install -D -m 0644 "omniverse/source/apps/$APP" "omniverse-app/apps/$APP"
    copy_ext "omniverse/source/extensions/$EXT" "omniverse-app/extensions/$EXT"
    echo "Exported $APP and $EXT into omniverse-app/"
    ;;
  install)
    if [ ! -d omniverse/.git ]; then
      git clone "$TEMPLATE_URL" omniverse
      git -C omniverse checkout -q "$TEMPLATE_COMMIT"
    fi
    install -D -m 0644 "omniverse-app/apps/$APP" "omniverse/source/apps/$APP"
    copy_ext "omniverse-app/extensions/$EXT" "omniverse/source/extensions/$EXT"
    # Register the app with the template's build and its extension precache.
    grep -q "define_app(\"$APP\")" omniverse/premake5.lua || printf '\ndefine_app("%s")\n' "$APP" >> omniverse/premake5.lua
    python3 - "$APP" <<'EOF'
import re, sys
path = "omniverse/repo.toml"
text = open(path).read()
entry = '"${root}/source/apps/%s"' % sys.argv[1]
if entry not in text:
    text = re.sub(r"(\[repo_precache_exts\][^\[]*?apps = )\[\s*\]", lambda m: m.group(1) + "[" + entry + "]", text, count=1, flags=re.S)
    open(path, "w").write(text)
EOF
    (cd omniverse && ./repo.sh build)
    echo "Built. Run it with: scripts/run_viewer.sh"
    ;;
  *)
    sed -n '2,14p' "$0"
    exit 1
    ;;
esac
