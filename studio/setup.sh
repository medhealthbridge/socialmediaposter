#!/bin/bash
# Installs everything the studio needs on a fresh Debian or Ubuntu machine, then makes a short test video.
#   bash studio/setup.sh            into /opt/studio
#   STUDIO_HOME=~/studio bash ...   somewhere else (set the same variable when you render)
# Safe to run again: it only adds what is missing.
set -euo pipefail
cd "$(dirname "$0")"
HOME_DIR="${STUDIO_HOME:-/opt/studio}"
SF2=/usr/share/sounds/sf2/FluidR3_GM.sf2
mkdir -p "$HOME_DIR/voice-cache"

need=()
command -v fluidsynth >/dev/null || need+=(fluidsynth)
[ -f "$SF2" ] || need+=(fluid-soundfont-gm)
command -v ffmpeg >/dev/null || need+=(ffmpeg)
command -v zip >/dev/null || need+=(zip)
command -v montage >/dev/null || need+=(imagemagick)
if [ ${#need[@]} -gt 0 ]; then apt-get update -q; apt-get install -y -q --no-install-recommends "${need[@]}"; fi

[ -d node_modules/@fontsource-variable/archivo ] || npm ci
node -e "require('playwright')" 2>/dev/null || { echo "Playwright and its Chromium are needed: npm install playwright && npx playwright install chromium"; exit 1; }

command -v uv >/dev/null || python3 -m pip install -q uv || python3 -m pip install -q --break-system-packages uv
# The voice. torch 2.7.1 is on purpose: the newest one no longer has torch.jit.script, which a library under Kokoro calls.
[ -x "$HOME_DIR/tts/bin/python" ] || uv venv -q --python 3.12 "$HOME_DIR/tts"
VIRTUAL_ENV="$HOME_DIR/tts" uv pip install -q --torch-backend cpu "kokoro==0.9.4" "misaki[en]==0.9.4" "torch==2.7.1" soundfile numpy scipy pyloudnorm mido num2words \
  "en_core_web_sm @ https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl"
# The listener that checks the finished videos.
[ -x "$HOME_DIR/asr/bin/python" ] || uv venv -q --python 3.12 "$HOME_DIR/asr"
VIRTUAL_ENV="$HOME_DIR/asr" uv pip install -q faster-whisper numpy num2words
# The music: eight loops, written by music.py.
[ -f "$HOME_DIR/beds/corner-radio.wav" ] || { mkdir -p "$HOME_DIR/beds"; "$HOME_DIR/tts/bin/python" music.py "$HOME_DIR/beds" "$SF2"; }

echo "Installed. Making a short test video…"
STUDIO_HOME="$HOME_DIR" node render.mjs test/first-video.txt --out "$HOME_DIR/test-out" --workers 1
[ -s "$HOME_DIR/test-out/0003/video.mp4" ] || { echo "The test video was not made. The lines above say why."; exit 1; }
echo "Ready. Watch $HOME_DIR/test-out/0003/video.mp4"
