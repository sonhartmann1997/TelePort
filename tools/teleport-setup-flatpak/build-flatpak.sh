#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_ID="io.teleport.SetupStudio"
RUNTIME_VER="${RUNTIME_VER:-50}"
BUILD_BASE="${BUILD_BASE:-/tmp/teleport-flatpak-build}"
BUILD_DIR="${BUILD_BASE}/build"
REPO_DIR="${BUILD_BASE}/repo"
BUNDLE_OUT="${BUNDLE_OUT:-${BUILD_BASE}/TelePort-Setup-Studio.flatpak}"

ARCH="$(uname -m)"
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

if [ "${SKIP_INSTALL:-0}" != "1" ]; then
  echo ">>> Installing ${APP_ID} for current user..."
  flatpak install --user --reinstall -y "${BUNDLE_OUT}"
  echo ">>> Installed! Launch via: flatpak run ${APP_ID}"
fi
