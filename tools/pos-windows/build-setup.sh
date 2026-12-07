#!/bin/sh
set -eu

source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
site_dir=$(CDPATH='' cd -- "$source_dir/../.." && pwd)
output="$site_dir/studio/pos/downloads/ASMs-POS-Setup.exe"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT

cp "$source_dir/go.mod" "$source_dir/main_windows.go" "$build_dir/"
cd "$build_dir"
go run -buildvcs=false github.com/tc-hib/go-winres@v0.3.3 simply \
  --arch amd64,arm64 --manifest gui --icon "$site_dir/assets/asm-logo-icon.png" \
  --product-name 'ASMs POS' --file-description 'ASMs POS for Windows' \
  --file-version 2.0.0 --product-version 2.0.0 --copyright 'ASM Technologies'

flags='-H=windowsgui -s -w -buildid= -X main.posURL=https://pos.asmtechnologies.in/studio/pos/?desktop=1'
for arch in amd64 arm64; do
  GOOS=windows GOARCH="$arch" CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags "$flags" -o "$build_dir/ASMs-POS-$arch.exe"
done
convert "$site_dir/assets/asm-logo-icon.png" -define icon:auto-resize=128,64,48,32,16 "$build_dir/setup.ico"
makensis -WX "-DOUTPUT=$output" "-DPOS_ICON=$build_dir/setup.ico" \
  "-DAPP_X64=$build_dir/ASMs-POS-amd64.exe" "-DAPP_ARM64=$build_dir/ASMs-POS-arm64.exe" \
  "-DGO_LICENSE=$(go env GOROOT)/LICENSE" "$source_dir/setup.nsi"
