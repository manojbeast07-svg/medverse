#!/usr/bin/env bash
# Launch the MedVerse XR Omniverse app. Its MedVerse XR panel talks to the backend,
# so start scripts/run_backend.sh first.
set -euo pipefail
cd "$(dirname "$0")/../omniverse"
exec ./_build/linux-x86_64/release/medverse.editor.kit.sh "$@"
