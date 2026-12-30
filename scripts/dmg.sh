#!/bin/bash
# Builds the disk image for a release: target/dmg/Local-Vault-<version>-<arch>.dmg and its checksum.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./app/tauri.conf.json').version ?? require('./package.json').version")
case $(uname -m) in arm64) arch=apple-silicon target=aarch64-apple-darwin ;; *) arch=intel target=x86_64-apple-darwin ;; esac
out="$PWD/target/dmg" name="Local-Vault-$version-$arch.dmg"

# Without this, the app would carry the folder names of the Mac that built it.
export RUSTFLAGS="--remap-path-prefix=$PWD=/src --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$HOME=/home"
export CFLAGS="-ffile-prefix-map=$HOME=/home" CARGO_TARGET_DIR="$out/build"
(cd app && npx tauri build --bundles app)

app="$out/build/release/bundle/macos/Vault.app"
codesign --verify --deep --strict "$app"
if grep -raqF "$HOME" "$app"; then echo "The app still holds the path $HOME" >&2; exit 1; fi

stage=$(mktemp -d); trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/Vault.app"
ln -s /Applications "$stage/Applications"
node scripts/licences.mjs "$target" > "$stage/Licences.txt"
hdiutil create -quiet -ov -volname "Local Vault $version" -srcfolder "$stage" -fs HFS+ -format UDZO -imagekey zlib-level=9 "$out/$name"
hdiutil verify -quiet "$out/$name"
(cd "$out" && shasum -a 256 "$name" | tee "$name.sha256")
