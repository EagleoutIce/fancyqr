# Thank you for every contribution

Just select and or create an issue, work on that in your own fork and open a pull-request!

If you have any questions, just send me a mail at: <florian.sihler@uni-ulm.de>.

## Checks

- `l3build check` runs the regression tests.
- `l3build scan` draws 1000 codes over all styles with random texts, seeds and sizes, scans each at 100, 150 and 300 dpi with zxing and ZBar, and lists every code that does not scan (it fails if one does not). It needs `pdftoppm`, `zbarimg` and the Python packages `zxing-cpp` and `Pillow`. Narrow it down with the environment variables `SCAN_COUNT`, `SCAN_DPI` (e.g. `"100 300"`) and `SCAN_STYLES` (e.g. `"castle christmas"`), and pick the Python with `SCAN_PYTHON`, as in `SCAN_COUNT=100 SCAN_STYLES=castle l3build scan`. It calls `tests/scan/scancheck.py`, which also takes `--keep <dir>` to save the failing renders.

## Web page

`web/` holds the page that configures codes. `l3build serve` builds it and shows it, compiling with the local pdflatex, at <http://127.0.0.1:8000/fancyqr/>, `l3build site` only builds it into `build/site`. Published, it compiles with the free service latex.ytotech.com, which allows 6 compiles a minute. The CI tests and builds it on every run and deploys it, with the manual, from `main` to GitHub Pages (source "GitHub Actions"). The branch `gh-pages` only holds the files that the README links. None of it is part of the CTAN package.

## Releasing

1. Start the entry of the version in `CHANGELOG.md` (`## vX.Y (unreleased)`) with a plain paragraph. CTAN announces it.
2. `l3build tag vX.Y` sets version and date everywhere, then commits, tags and pushes after you confirm.
3. `l3build release` runs the tests, packs `fancyqr-ctan.zip` and checks the upload. It sends nothing.
4. `l3build upload` sends it to CTAN.
