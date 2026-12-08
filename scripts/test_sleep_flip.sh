#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
javac -d "$tmp" app/src/main/java/com/z2846852/bodytrace/PhoneFlipGate.java scripts/java_tests/com/z2846852/bodytrace/PhoneFlipGateTest.java
java -cp "$tmp" com.z2846852.bodytrace.PhoneFlipGateTest
