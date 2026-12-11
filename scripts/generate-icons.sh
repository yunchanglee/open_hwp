#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

mkdir -p src/assets src-tauri/icons src-tauri/resources/icons

# Copy master logo and document SVGs for frontend UI
cp assets/icons/icon.svg src/assets/logo.svg
cp assets/icons/doc-hwp.svg src/assets/doc-hwp.svg
cp assets/icons/doc-hwpx.svg src/assets/doc-hwpx.svg

# Generate Tauri app icons (32x32.png, 128x128.png, 128x128@2x.png, etc.)
npx tauri icon assets/icons/icon.svg

# Ensure 256x256.png, 512x512.png, and icon.svg exist for Linux hicolor / AppImage
rsvg-convert -w 256 -h 256 assets/icons/icon.svg -o src-tauri/icons/256x256.png
rsvg-convert -w 512 -h 512 assets/icons/icon.svg -o src-tauri/icons/512x512.png
cp assets/icons/icon.svg src-tauri/icons/icon.svg

# Generate Linux MIME SVGs
cp assets/icons/doc-hwp.svg src-tauri/resources/icons/application-x-hwp.svg
cp assets/icons/doc-hwpx.svg src-tauri/resources/icons/application-vnd.hancom.hwpx.svg

# Resolve ImageMagick binary cleanly (never fall back to Windows System32/convert.exe)
if command -v magick >/dev/null 2>&1; then
  CONVERT_CMD="magick"
elif command -v convert >/dev/null 2>&1; then
  CONVERT_PATH="$(command -v convert)"
  if [[ "$CONVERT_PATH" == */System32/* ]] || [[ "$CONVERT_PATH" == *system32* ]]; then
    echo "[generate-icons] ERROR: ImageMagick 'magick' not found on PATH (refusing Windows System32/convert.exe)." >&2
    exit 1
  fi
  CONVERT_CMD="convert"
else
  echo "[generate-icons] ERROR: Neither ImageMagick 'magick' nor 'convert' is installed." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# Generate multi-resolution app icon.ico (16, 24, 32, 48, 64, 128, 256px)
APP_PNG_LIST=()
for sz in 16 24 32 48 64 128 256; do
  OUT_PNG="$TMP_DIR/app-${sz}.png"
  rsvg-convert -w "$sz" -h "$sz" "assets/icons/icon.svg" -o "$OUT_PNG"
  APP_PNG_LIST+=("$OUT_PNG")
done
"$CONVERT_CMD" "${APP_PNG_LIST[@]}" "src-tauri/icons/icon.ico"

# Generate Windows multi-resolution document icons (.ico: 16, 24, 32, 48, 64, 128, 256px)
for doc in doc-hwp doc-hwpx; do
  PNG_LIST=()
  for sz in 16 24 32 48 64 128 256; do
    OUT_PNG="$TMP_DIR/${doc}-${sz}.png"
    rsvg-convert -w "$sz" -h "$sz" "assets/icons/${doc}.svg" -o "$OUT_PNG"
    PNG_LIST+=("$OUT_PNG")
  done
  "$CONVERT_CMD" "${PNG_LIST[@]}" "src-tauri/resources/icons/${doc}.ico"
done

echo "[generate-icons] Done: src-tauri/icons/ and src-tauri/resources/icons/"
