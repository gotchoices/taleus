#!/bin/sh
# pack-sereus.sh — pack @serfab/cadre-rn and @serfab/cadre-client from a sereus clone into
# .local-packages/, where package.json takes them from until a sereus release has both.
#
#   yarn sereus:pack                     # the clone at ../sereus beside the taleus repository
#   SEREUS_DIR=/path/to/sereus yarn sereus:pack
#
# Then `yarn install`. Repeat after pulling sereus. Each package is rebuilt clean first, so a stale
# file in its dist/ is not packed.
set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
sereus=${SEREUS_DIR:-$here/../../../../../sereus}
[ -d "$sereus/packages/cadre-client" ] || { echo "pack-sereus: no sereus clone at $sereus (set SEREUS_DIR)" >&2; exit 2; }
mkdir -p "$here/.local-packages"

for package in cadre-client cadre-rn; do
	echo "pack-sereus: $package"
	(cd "$sereus/packages/$package" && yarn clean >/dev/null && yarn build && yarn pack --out "$here/.local-packages/serfab-$package.tgz")
done
echo "pack-sereus: packed from sereus $(git -C "$sereus" rev-parse --short HEAD); now run yarn install"
