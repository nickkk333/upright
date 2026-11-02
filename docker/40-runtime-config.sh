#!/bin/sh
# Runs from /docker-entrypoint.d before nginx starts and writes the single runtime
# setting the static bundle needs. Leave CAMERA_STREAM_URL empty to use the camera
# of whichever browser opens the page.
set -eu

stream_url="${CAMERA_STREAM_URL:-}"
escaped_url=$(printf '%s' "$stream_url" | sed 's/\\/\\\\/g; s/"/\\"/g')

cat > /usr/share/nginx/html/config.js <<EOF
// Generated from CAMERA_STREAM_URL at container start. Do not edit.
window.__UPRIGHT_CONFIG__ = {
  cameraStreamUrl: "${escaped_url}",
};
EOF
