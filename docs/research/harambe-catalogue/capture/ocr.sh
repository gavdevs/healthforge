#!/bin/bash
# OCR the image-only Harambe manuals (public PDFs) so their text is searchable.
set -u
cd "$(dirname "$0")/raw"
for f in pdf__bandmanual.pdf pdf__cyberplatemanual.pdf pdf__barmanualv1.pdf pdf__Bar_Manual_v1.pdf pdf__Belt_Manual.pdf pdf__door_anchor_manual.pdf; do
  base="${f%.pdf}"
  out="${base}.ocr.txt"
  [ -s "$out" ] && continue
  rm -rf "/tmp/ocr_$$"; mkdir -p "/tmp/ocr_$$"
  pdftoppm -r 200 -png "$f" "/tmp/ocr_$$/p" 2>/dev/null
  : > "$out"
  for img in /tmp/ocr_$$/p*.png; do
    echo "=== $(basename "$img" .png) ===" >> "$out"
    tesseract "$img" - --psm 3 2>/dev/null >> "$out"
  done
  rm -rf "/tmp/ocr_$$"
  echo "done $out $(wc -c < "$out") bytes"
done
