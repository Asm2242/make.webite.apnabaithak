#!/bin/sh
set -eu

: "${POS_RELEASE_KEY:?Path to the existing ASMs POS desktop signing key}"
release_version=${1:?Supply the desktop release version}
release_notes=${2:?Supply the release notes}
source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
site_dir=$(CDPATH='' cd -- "$source_dir/../.." && pwd)
download_dir="$site_dir/studio/pos/downloads"
installer="ASMs-POS-Desktop-$release_version-Setup.exe"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT

openssl pkey -in "$POS_RELEASE_KEY" -pubout -outform DER | tail -c 32 | base64 -w0 > "$build_dir/update.pub"
cmp "$source_dir/update.pub" "$build_dir/update.pub"
cp "$source_dir/"*.go "$source_dir/go.mod" "$source_dir/go.sum" "$source_dir/update.pub" "$source_dir/brand.png" "$build_dir/"
cd "$build_dir"

go run -buildvcs=false github.com/tc-hib/go-winres@v0.3.3 simply \
  --arch amd64 --manifest gui --icon "$site_dir/assets/asm-logo-icon.png" \
  --product-name 'ASMs POS Desktop' --file-description 'ASMs POS Desktop' \
  --file-version "$release_version" --product-version "$release_version" --copyright 'ASM Technologies'
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags "-H=windowsgui -s -w -buildid= -X main.version=$release_version" -o "$build_dir/asms-pos.exe"

cp "$(go env GOROOT)/LICENSE" "$build_dir/licenses.txt"
for module in github.com/lxn/walk github.com/lxn/win go.etcd.io/bbolt golang.org/x/sys gopkg.in/Knetic/govaluate.v3; do
  module_dir=$(go list -m -f '{{.Dir}}' "$module")
  printf '\n%s\n\n' "$module" >> "$build_dir/licenses.txt"
  cat "$module_dir/LICENSE" >> "$build_dir/licenses.txt"
done

convert "$site_dir/assets/asm-logo-icon.png" -define icon:auto-resize=128,64,48,32,16 "$build_dir/setup.ico"
if [ -n "${POS_TRAINING_DIR:-}" ]; then
  : "${POS_FULL_OUT:?Supply an absolute output path for the full setup}"
  makensis -WX "-DOUTPUT=$POS_FULL_OUT" "-DPOS_ICON=$build_dir/setup.ico" \
    "-DAPP=$build_dir/asms-pos.exe" "-DLICENSES=$build_dir/licenses.txt" \
    "-DVERSION=$release_version" "-DTRAINING_DIR=$POS_TRAINING_DIR" "$source_dir/setup.nsi"
else
  makensis -WX "-DOUTPUT=$download_dir/$installer" "-DPOS_ICON=$build_dir/setup.ico" \
    "-DAPP=$build_dir/asms-pos.exe" "-DLICENSES=$build_dir/licenses.txt" \
    "-DVERSION=$release_version" "$source_dir/setup.nsi"
  python "$source_dir/sign-release.py" "$POS_RELEASE_KEY" "$release_version" "$release_notes" "$download_dir/$installer"
fi
