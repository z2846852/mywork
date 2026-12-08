#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if ! command -v javac >/dev/null; then
  # Java 21 source launcher accepts additional classes in one source file.
  {
    cat scripts/java_tests/com/z2846852/bodytrace/PhoneFlipGateTest.java
    tail -n +2 app/src/main/java/com/z2846852/bodytrace/PhoneFlipGate.java
  } > "$tmp/PhoneFlipGateTest.java"
  java "$tmp/PhoneFlipGateTest.java"
  exit
fi
javac -d "$tmp" app/src/main/java/com/z2846852/bodytrace/PhoneFlipGate.java scripts/java_tests/com/z2846852/bodytrace/PhoneFlipGateTest.java
java -cp "$tmp" com.z2846852.bodytrace.PhoneFlipGateTest
