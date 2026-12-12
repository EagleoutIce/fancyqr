#!/usr/bin/env bash
# Builds the page into build/site: build.sh [serve [PORT]]
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
site=build/site thumbs=build/thumbs

styles=(default)
for file in fancyqr-style-*.code; do file=${file#fancyqr-style-}; styles+=("${file%.code}"); done

if [[ ! -f $thumbs/all.pdf || -n $(find . -maxdepth 1 \( -name '*.sty' -o -name '*.code' \) -newer $thumbs/all.pdf) ]]; then
  rm -rf $thumbs && mkdir -p $thumbs
  {
    echo '\documentclass{article}\usepackage{fancyqr}\fancyqrset{persist=false}\hoffset=-1in\voffset=-1in\begin{document}'
    echo '\def\page#1{\setbox0\hbox{#1}\pdfpagewidth=\wd0\pdfpageheight=\ht0\shipout\box0}'
    printf '\\page{\\fancyqr[style=%s,seed=4,tight]{https://example.org}}\n' "${styles[@]}"
    echo '\end{document}'
  } > $thumbs/all.tex
  TEXINPUTS="$PWD:" extra_mem_top=20000000 extra_mem_bot=20000000 \
    pdflatex -halt-on-error -interaction=batchmode -output-directory=$thumbs all.tex ||
    { cat $thumbs/all.log >&2; exit 1; }
  for i in "${!styles[@]}"; do
    pdftoppm -png -scale-to 240 -singlefile -f $((i + 1)) $thumbs/all.pdf "$thumbs/${styles[i]}"
  done
fi

rm -rf $site && mkdir -p $site/tex $site/thumbs
cp web/index.html web/style.css $site
cp fancyqr.sty fancyqr-style-*.code $site/tex
cp $thumbs/*.png $site/thumbs
if [[ -f fancyqr-doc.pdf ]]; then cp fancyqr-doc.pdf $site; fi
touch $site/.nojekyll

esbuild=(esbuild)
command -v esbuild > /dev/null || esbuild=(npx -y esbuild@0.28)
"${esbuild[@]}" web/app.ts --bundle --minify --log-level=warning --outfile=$site/app.js \
  --define:STYLES="[$(printf '"%s",' "${styles[@]}" | sed 's/,$//')]"

if [[ ${1:-} == serve ]]; then
  root=$(mktemp -d)
  trap 'rm -rf "$root"' EXIT
  ln -s "$PWD/$site" "$root/fancyqr"
  echo "http://127.0.0.1:${2:-8000}/fancyqr/"
  python3 -m http.server "${2:-8000}" --bind 127.0.0.1 --directory "$root"
fi
