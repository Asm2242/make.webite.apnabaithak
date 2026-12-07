#!/bin/sh
set -eu

source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
site_dir=$(CDPATH='' cd -- "$source_dir/../.." && pwd)
download_dir="$site_dir/studio/pos/downloads"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT

mkdir -p "$download_dir"
cp "$source_dir/go.mod" "$source_dir/main_windows.go" "$build_dir/"
cd "$build_dir"

go run -buildvcs=false github.com/tc-hib/go-winres@v0.3.3 simply \
  --arch amd64,arm64 --manifest gui --icon "$site_dir/assets/asm-logo-icon.png" \
  --product-name 'ASM Counter' --file-description 'ASM Counter for Windows' \
  --file-version 1.0.0 --product-version 1.0.0 --copyright 'ASM Technologies'

GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags '-H=windowsgui -s -w -buildid=' -o "$download_dir/ASM-Counter-Windows-x64.exe"
GOOS=windows GOARCH=arm64 CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags '-H=windowsgui -s -w -buildid=' -o "$download_dir/ASM-Counter-Windows-ARM64.exe"
cp "$(go env GOROOT)/LICENSE" "$download_dir/Go-runtime-license.txt"
