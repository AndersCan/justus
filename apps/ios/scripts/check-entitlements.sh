#!/bin/bash
# Fails when a signed app does not carry the domain whose links open it.
# Usage: check-entitlements.sh <path to Justus.app>
set -euo pipefail

domain="applinks:anderscan.github.io"
signed="$(codesign -d --entitlements - --xml "$1")"
if [[ "$signed" != *"$domain"* ]]; then
  echo "error: $1 is not signed for $domain, so links would open the web page and not the app" >&2
  exit 1
fi
echo "check-entitlements: signed for $domain"
