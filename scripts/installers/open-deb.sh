#!/bin/sh
set -eu

DEB="$1"
EVIDENCE="$2"
PLATFORM=linux/amd64
UBUNTU_IMAGES="ubuntu:22.04 ubuntu:24.04"
NODE_IMAGE=node:24-bullseye
NODE_VOLUME=installers-node
HERE="$(cd "$(dirname "$0")" && pwd)"
DEB_DIR="$(cd "$(dirname "$DEB")" && pwd)"
DEB_NAME="$(basename "$DEB")"

mkdir -p "$EVIDENCE"
EVIDENCE_DIR="$(cd "$EVIDENCE" && pwd)"

docker run --rm --platform "$PLATFORM" -v "$NODE_VOLUME:/tools" "$NODE_IMAGE" cp /usr/local/bin/node /tools/node

for image in $UBUNTU_IMAGES; do
  echo "opening $DEB_NAME on $image"
  docker run --rm --platform "$PLATFORM" --security-opt seccomp=unconfined \
    -v "$NODE_VOLUME:/tools:ro" -v "$HERE:/installers:ro" -v "$DEB_DIR:/packages:ro" -v "$EVIDENCE_DIR:/evidence" \
    "$image" bash /installers/open-deb-inside.sh "/packages/$DEB_NAME" /evidence
done
