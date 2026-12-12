#!/usr/bin/env bash
# Builds the page into build/site: build.sh [serve [PORT]]
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
site=build/site thumbs=build/thumbs

styles=(default)
for file in fancyqr-style-*.code; do file=${file#fancyqr-style-}; styles+=("${file%.code}"); done

# previews: the corner of a code in every style, and every pattern; a failed build leaves the old site alone
if [[ ! -f $thumbs/all.pdf || -n $(find . web -maxdepth 1 \( -name '*.sty' -o -name '*.code' -o -name patterns.tex \) -newer $thumbs/all.pdf) ]]; then
  new=$thumbs.new
  rm -rf $new && mkdir -p $new
  {
    echo '\documentclass{article}\usepackage{fancyqr}\fancyqrset{persist=false}\hoffset=-1in\voffset=-1in\begin{document}'
    echo '\def\page#1{\setbox0\hbox{#1}\pdfpagewidth=\wd0\pdfpageheight=\dimexpr\ht0+\dp0\relax\shipout\box0}'
    printf '\\page{\\fancyqr[style=%s,seed=12,tight]{https://example.org}}\n' "${styles[@]}"
    cat web/patterns.tex
    printf '\\patterns{%s}\n' "${styles[@]}"
    echo '\immediate\write\names{\list}\end{document}'
  } > $new/all.tex
  TEXINPUTS="$PWD:" extra_mem_top=20000000 extra_mem_bot=20000000 \
    pdflatex -halt-on-error -interaction=batchmode -output-directory=$new all.tex > /dev/null ||
    { grep -A 9 '^!' $new/all.log >&2; exit 1; }
  i=0
  for style in "${styles[@]}"; do
    pdftoppm -png -scale-to 440 -W 246 -H 246 -singlefile -f $((i += 1)) $new/all.pdf "$new/$style"
  done
  for name in $(< $new/pages.txt); do
    pdftoppm -png -scale-to 96 -singlefile -f $((i += 1)) $new/all.pdf "$new/${name/:/-}"
  done
  rm -rf $thumbs && mv $new $thumbs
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
  --define:PATTERNS="{$(sed 's/,$//' $thumbs/names.txt)}"

if [[ ${1:-} == serve ]]; then exec python3 web/serve.py "${2:-8000}"; fi
