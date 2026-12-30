#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_ID="io.teleport.SetupStudio"
BUILD_BASE="${BUILD_BASE:-/tmp/teleport-flatpak-build}"
BUILD_DIR="${BUILD_BASE}/build"
REPO_DIR="${BUILD_BASE}/repo"
BUNDLE_OUT="${BUNDLE_OUT:-${BUILD_BASE}/TelePort-Setup-Studio.flatpak}"

SKIP_INSTALL="${SKIP_INSTALL:-0}"
for arg in "$@"; do
  case "$arg" in
    --no-install) SKIP_INSTALL=1 ;;
    -h|--help)
      echo "Usage: $(basename "$0") [--no-install]"
      echo "Env: RUNTIME_VER=<ver> BUILD_BASE=<dir> BUNDLE_OUT=<file> SKIP_INSTALL=1"
      exit 0
      ;;
  esac
done

ARCH="$(uname -m)"

# Auto-detect highest installed org.gnome.Platform runtime if RUNTIME_VER is not explicitly forced
if [ -z "${RUNTIME_VER:-}" ]; then
  DETECTED_VER="$(flatpak list --runtime --columns=application,branch 2>/dev/null \
    | awk '$1 == "org.gnome.Platform" { print $2 }' \
    | grep -E '^[0-9]+$' \
    | sort -rn \
    | head -n 1 || true)"
  RUNTIME_VER="${DETECTED_VER:-50}"
fi

echo ">>> Pre-checking Python modules..."
python3 -m py_compile "${SCRIPT_DIR}/app/teleport_setup_studio.py" "${SCRIPT_DIR}/app/studio_modules/"*.py

if command -v desktop-file-validate >/dev/null 2>&1; then
  desktop-file-validate "${SCRIPT_DIR}/io.teleport.SetupStudio.desktop" || echo ">>> Warnung: desktop-file-validate Hinweis"
fi
if command -v appstreamcli >/dev/null 2>&1; then
  appstreamcli validate --no-net "${SCRIPT_DIR}/io.teleport.SetupStudio.metainfo.xml" || echo ">>> Warnung: appstreamcli Hinweis"
fi

echo ">>> Building ${APP_ID} (Runtime: org.gnome.Platform/${ARCH}/${RUNTIME_VER})"
rm -rf "${BUILD_DIR}" "${REPO_DIR}"
mkdir -p "${BUILD_DIR}/files" "${REPO_DIR}"

if flatpak info "org.gnome.Sdk//${RUNTIME_VER}" >/dev/null 2>&1; then
  flatpak build-init "${BUILD_DIR}" "${APP_ID}" "org.gnome.Sdk" "org.gnome.Platform" "${RUNTIME_VER}"
else
  cat > "${BUILD_DIR}/metadata" <<EOF
[Application]
name=${APP_ID}
runtime=org.gnome.Platform/${ARCH}/${RUNTIME_VER}
sdk=org.gnome.Sdk/${ARCH}/${RUNTIME_VER}
command=teleport-setup-studio
EOF
fi

install -Dm755 "${SCRIPT_DIR}/app/teleport_setup_studio.py" "${BUILD_DIR}/files/bin/teleport-setup-studio"
mkdir -p "${BUILD_DIR}/files/bin/studio_modules"
install -Dm644 "${SCRIPT_DIR}/app/studio_modules/"*.py "${BUILD_DIR}/files/bin/studio_modules/"
install -Dm644 "${SCRIPT_DIR}/io.teleport.SetupStudio.desktop" "${BUILD_DIR}/files/share/applications/${APP_ID}.desktop"
install -Dm644 "${SCRIPT_DIR}/io.teleport.SetupStudio.svg" "${BUILD_DIR}/files/share/icons/hicolor/scalable/apps/${APP_ID}.svg"
install -Dm644 "${SCRIPT_DIR}/io.teleport.SetupStudio.metainfo.xml" "${BUILD_DIR}/files/share/metainfo/${APP_ID}.metainfo.xml"

flatpak build-finish "${BUILD_DIR}" \
  --command=teleport-setup-studio \
  --share=ipc \
  --share=network \
  --device=dri \
  --socket=wayland \
  --socket=fallback-x11 \
  --filesystem=home \
  --filesystem=/tmp \
  --talk-name=org.freedesktop.Flatpak

flatpak build-export "${REPO_DIR}" "${BUILD_DIR}"
flatpak build-bundle "${REPO_DIR}" "${BUNDLE_OUT}" "${APP_ID}"

echo ">>> Bundle created: ${BUNDLE_OUT}"
ls -lh "${BUNDLE_OUT}"

if [ "${SKIP_INSTALL}" != "1" ]; then
  echo ">>> Installing ${APP_ID} for current user..."
  flatpak install --user --reinstall -y "${BUNDLE_OUT}"
  echo ">>> Installed! Launch via: flatpak run ${APP_ID}"
fi
