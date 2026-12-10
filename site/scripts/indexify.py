# Preview-only: rewrites directory links ("guides/x/") to "guides/x/index.html" in a built site, for
# hosts that do not serve index.html for a directory (the claude.ai artifact preview). Not used by
# the GitHub Pages deploy.
#
#   RELATIVE=1 npm run build && python3 scripts/indexify.py dist
import re, sys, pathlib
root = pathlib.Path(sys.argv[1])
pat = re.compile(r'href="((?:\./|\.\./|[a-z])[^"#:]*?/)(#[^"]*)?"')
for f in root.rglob('*.html'):
    s = f.read_text()
    s2 = pat.sub(lambda m: f'href="{m.group(1)}index.html{m.group(2) or ""}"', s)
    s2 = s2.replace('href="./"', 'href="./index.html"')
    f.write_text(s2)
