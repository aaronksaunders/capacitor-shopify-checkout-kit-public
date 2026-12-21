# Generates the docs pages under src/content/docs from the plugin's README.md, docs/GUIDE.md,
# packages/biometric-sign-in/README.md and CHANGELOG.md, so those files stay the single source. Also writes src/data/meta.json (version,
# license, author, latest release) and src/data/latest-release.md for the landing page.
#
#   python3 site/scripts/gen.py . site/src/content/docs        (from the repository root)
#
# Pages not listed in `pages` below (index.mdx, native-setup, platform-support, error-codes) are
# written by hand and left alone. `dev-only` blocks are removed, as scripts/export-public.mjs does.
# SITE_BASE (default "/") prefixes the cross-page links it rewrites.
#
# Starlight cannot draw Mermaid, so each ```mermaid block becomes a link to an SVG in
# site/public/diagrams/, named after a hash of the block. Commit those files: CI has no Mermaid. After
# changing a diagram, run this where `mmdc` (@mermaid-js/mermaid-cli) is on the PATH, and it renders
# the new SVG and removes the old one. It exits with an error if an SVG is missing and `mmdc` is not there.
import re, sys, os, json, glob, hashlib, shutil, subprocess, tempfile
src = sys.argv[1]; out = sys.argv[2]

def first(*paths):
    """The first of `paths` that exists: the repository layout, or an unpacked npm tarball."""
    for p in paths:
        if os.path.exists(p): return p
    sys.exit(f"none of {paths} exists")

def strip_dev_only(md):
    """Removes <!-- dev-only --> ... <!-- /dev-only --> blocks, which never go public."""
    md = re.sub(r'(?<=\n\n)<!-- dev-only -->\n[\s\S]*?<!-- /dev-only -->\n\n', '', md)
    md = re.sub(r'<!-- dev-only -->\n[\s\S]*?<!-- /dev-only -->\n', '', md)
    return re.sub(r'<!-- dev-only -->[\s\S]*?<!-- /dev-only -->', '', md)

guide = strip_dev_only(open(first(f"{src}/docs/GUIDE.md", f"{src}/GUIDE.md")).read())
readme = strip_dev_only(open(first(f"{src}/README.md", f"{src}/package/README.md")).read())
biometric = strip_dev_only(open(f"{src}/packages/biometric-sign-in/README.md").read())
changelog = strip_dev_only(open(f"{src}/CHANGELOG.md").read())

def slug(s):
    s = re.sub(r'`', '', s.strip().lower())
    s = re.sub(r'[^\w\- ]', '', s)
    return s.replace(' ', '-')

def sections(md):
    """split on H2 (outside code fences) -> list of (title, body)"""
    out, cur, title, fence = [], [], None, False
    for line in md.split('\n'):
        if line.startswith('```'): fence = not fence
        if not fence and line.startswith('## '):
            out.append((title, '\n'.join(cur))); title, cur = line[3:].strip(), []
        else:
            cur.append(line)
    out.append((title, '\n'.join(cur)))
    return out

G = dict(sections(guide)); R = dict(sections(readme))
# The biometric sign-in package's README ("B") is one page: its text without the title.
B = re.sub(r'^# .*\n', '', biometric)
guide_intro = G[None]; readme_intro = R[None]

# page plan: (path, title, description, [(source, heading or None for whole)]); sources are G(uide),
# R(eadme), B(iometric sign-in package README) and C(hangelog)
pages = [
 ("getting-started/overview", "Overview", "What the plugin does and how the docs are organised.", [("R", None), ("G", None)]),
 ("getting-started/installation", "Installation", "Install the plugin in a Capacitor 8 or 9 app.", [("R","Start here"),("R","Compatibility"),("R","Installation"),("R","Configuration")]),
 ("getting-started/quick-start", "Quick start", "The shortest path to a checkout on screen.", [("R","Quick start")]),
 ("getting-started/before-you-start", "Before you start", "Store domain, Storefront token, product and test payments.", [("G","Before you start")]),
 ("getting-started/create-a-cart", "Create a cart", "Create a cart with the Storefront API and get its checkoutUrl.", [("G","Create a cart")]),
 ("getting-started/present-checkout", "Present checkout", "Show Shopify checkout in a native sheet.", [("G","Present checkout")]),
 ("getting-started/run-on-a-device", "Run on a device", "Build and run on iOS and Android.", [("G","Run it on a device")]),
 ("getting-started/complete-example", "Complete example", "One file you can copy.", [("G","A complete example")]),
 ("guides/event-lifecycle", "Event lifecycle", "Which checkout events fire, and when.", [("G","The event lifecycle")]),
 ("guides/preloading", "Preloading", "Open checkout faster by preloading it.", [("G","Preloading")]),
 ("guides/customer-sign-in", "Customer sign-in", "Native Shopify customer account sign-in that prefills checkout.", [("G","Customer sign-in")]),
 ("guides/order-history", "Order history and tracking", "Orders, profile, addresses and where-is-my-order.", [("G","Order history")]),
 ("guides/register-device", "Register a device", "Send a device's push tokens to your own server as the signed-in customer.", [("G","Registering a device with your own server")]),
 ("guides/biometric-sign-in", "Biometric sign-in", "Face ID, Touch ID or fingerprint sign-in for returning customers.", [("B", None)]),
 ("guides/wallets", "Apple Pay and Google Pay", "Turn on wallets inside checkout.", [("G","Wallets in checkout")]),
 ("guides/appearance", "Appearance and theming", "Colours and styling of the native sheet.", [("G","Appearance and theming")]),
 ("guides/links", "Links inside checkout", "Handle links the buyer taps in checkout.", [("G","Links inside checkout")]),
 ("guides/location-requests", "Location requests", "Answer checkout's geolocation requests.", [("G","Location requests")]),
 ("guides/close-checkout", "Close checkout from code", "Dismiss the sheet programmatically.", [("G","Close checkout from code")]),
 ("guides/error-handling", "Error handling", "Rejected calls and checkoutFail.", [("G","Error handling")]),
 ("guides/reading-checkout-data", "Reading checkout data", "What the checkout events carry.", [("G","Reading checkout data")]),
 ("guides/analytics", "Analytics", "Send checkout events to your analytics.", [("G","Analytics")]),
 ("guides/web-fallback", "The web fallback", "What happens in a browser.", [("G","The web fallback")]),
 ("guides/testing", "Testing your integration", "Test payments, unit tests and development stores.", [("G","Testing your integration")]),
 ("reference/api", "API reference", "Every method, event and type.", [("R","API")]),
 ("reference/platform-differences", "Platform differences", "iOS, Android and web compared.", [("R","Platform differences")]),
 ("reference/known-limitations", "Known limitations", "What the plugin does not do yet.", [("R","Known limitations")]),
 ("reference/migrating", "Migrating from Checkout Sheet Kit", "Coming from Checkout Sheet Kit v3 or React Native.", [("G","Coming from Checkout Sheet Kit v3 or React Native")]),
 ("reference/glossary", "Glossary", "Shopify and Capacitor terms used in these docs.", [("G","Glossary")]),
 ("help/troubleshooting", "Troubleshooting", "Common errors and fixes.", [("G","Troubleshooting")]),
 ("help/faq", "FAQ", "Frequently asked questions.", [("R","FAQ"),("G","FAQ")]),
 ("reference/changelog", "Changelog", "Release history.", [("C", None)]),
]
used = set()
def body_of(srcn, h):
    d = {"G": G, "R": R}.get(srcn)
    if srcn == "C":
        return re.sub(r'^# Changelog\s*\n', '', changelog)
    if srcn == "B":
        return B
    if h is None:
        return d[None]
    used.add((srcn, h)); return d[h]

# anchor map: (source, anchor) -> page path ; headings H2..H6
anchor_map = {}
def index_headings(srcn, text, path, h2title=None):
    if h2title: anchor_map[(srcn, slug(h2title))] = (path, "")
    fence=False
    for line in text.split('\n'):
        if line.startswith('```'): fence = not fence
        # A whole-document page keeps its H2s; elsewhere they are indexed by h2title above.
        m = re.match(r'^(#{2,6}) (.*)' if srcn == 'B' else r'^(#{3,6}) (.*)', line)
        if m and not fence: anchor_map[(srcn, slug(m.group(2)))] = (path, slug(m.group(2)))
for path, title, desc, parts in pages:
    for s, h in parts:
        if s == "C": continue
        index_headings(s, body_of(s, h), path, h)
anchor_map[("G", "")] = ("getting-started/overview", "")
anchor_map[("R", "")] = ("getting-started/overview", "")
anchor_map[("B", "")] = ("guides/biometric-sign-in", "")
# The guide's short "Biometric sign-in" section only points to the package, so it has no page.
anchor_map[("G", "biometric-sign-in")] = ("guides/biometric-sign-in", "")
used.add(("G", "Biometric sign-in"))

SMALL = set("a an and as at but by for from in into nor of on or per the to vs via with".split())

KEEP = {"npm", "iOS", "macOS", "watchOS", "npx", "e.g.", "vs."}

def titlecase(text):
    """Title Case for page titles and headings. Words with code, inner capitals or digits keep their
    spelling (`present()`, API, iOS, v4, npm); short connecting words stay lower case except first and
    last; each part of a hyphenated word is capitalized (Sign-In)."""
    if text.startswith('`') or re.match(r'^[\w.]+\(', text): return text
    words = text.split(' ')
    def part(p, edge):
        m = re.match(r'^([^\w`]*)(.*)$', p); lead, core = m.group(1), m.group(2)
        if not core or core in KEEP or '`' in core or re.search(r'[A-Z0-9]', core[1:]): return p
        if not edge and core.lower() in SMALL: return lead + core.lower()
        return lead + core[:1].upper() + core[1:]
    def fix(w, edge):
        return '-'.join(part(p, edge or j > 0) for j, p in enumerate(w.split('-')))
    return ' '.join(fix(w, i == 0 or i == len(words) - 1) for i, w in enumerate(words))

def asides(md):
    """Turns a blockquote that opens with a bold lead-in (`> **Not yet verified everywhere.** ...`)
    into a Starlight aside: caution for warnings and unverified behaviour, note otherwise."""
    out, lines, i = [], md.split('\n'), 0
    while i < len(lines):
        m = re.match(r'^> \*\*(.+?)\*\*\s*(.*)$', lines[i])
        if not m:
            out.append(lines[i]); i += 1; continue
        block = [m.group(2)]; i += 1
        while i < len(lines) and lines[i].startswith('>'):
            block.append(lines[i][1:].lstrip(' ') if lines[i] != '>' else ''); i += 1
        title = m.group(1).rstrip('.:')
        title = re.sub(r'^(Warning|Note):\s*', '', title)
        kind = 'caution' if re.search(r'warning|not yet verified|secret', m.group(1), re.I) else 'note'
        out += [f':::{kind}[{title[:1].upper() + title[1:]}]', *block, ':::']
    return '\n'.join(out)

def titlecase_headings(md):
    """Applies titlecase to every Markdown heading outside code fences."""
    fence = False; out = []
    for line in md.split('\n'):
        if line.startswith('```'): fence = not fence
        m = None if fence else re.match(r'^(#{1,6}) (.*)$', line)
        out.append(f"{m.group(1)} {titlecase(m.group(2))}" if m else line)
    return '\n'.join(out)

BASE = os.environ.get("SITE_BASE", "/")
BLOB = "https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/"
def fix_links(text, srcn):
    def rep(m):
        label, url = m.group(1), m.group(2)
        # The plugin README and the package README link each other, and the guide, by public address, so that
        # the links work on npm and in an installed tarball. Here those documents are pages.
        url = re.sub(r'^' + BLOB + r'(?=(README\.md|docs/GUIDE\.md|packages/biometric-sign-in/README\.md)(#|$))', '', url)
        if re.match(r'^(https?:|mailto:)', url): return m.group(0)
        file, _, anc = url.partition('#')
        if file in ('', ): tgt = srcn
        elif file.endswith('biometric-sign-in/README.md'): tgt = 'B'  # before 'README.md'
        elif file.endswith('GUIDE.md'): tgt = 'G'
        elif file.endswith('README.md'): tgt = 'R'
        elif file.endswith('CHANGELOG.md'): return f'[{label}]({BASE}reference/changelog/)'
        elif file == 'LICENSE': return f'[{label}](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/LICENSE)'
        else: return m.group(0)
        p = anchor_map.get((tgt, anc))
        if not p:
            print("UNRESOLVED", srcn, url, file=sys.stderr); return label
        path, a = p
        return f'[{label}]({BASE}{path}/' + (f'#{a}' if a else '') + ')'
    return re.sub(r'\[([^\]]+)\]\(([^)\s]+)\)', rep, text)

DIAGRAMS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'diagrams')

def diagrams(md, page):
    """Replaces the ```mermaid blocks of `page` with its SVGs (see the header), white behind them so they
    read in both themes. The block's `accTitle` and `accDescr` lines become the image's alt text."""
    name, kept = page.replace('/', '-'), []
    def rep(m):
        source = m.group(1)
        file = f"{name}-{hashlib.sha256(source.encode()).hexdigest()[:8]}.svg"
        target = os.path.join(DIAGRAMS, file)
        if not os.path.exists(target):
            mmdc = shutil.which('mmdc')
            if not mmdc:
                sys.exit(f"{page}: {target} is missing; run where mmdc (@mermaid-js/mermaid-cli) is installed")
            os.makedirs(DIAGRAMS, exist_ok=True)
            with tempfile.TemporaryDirectory() as tmp:
                with open(f"{tmp}/diagram.mmd", 'w') as f: f.write(source)
                subprocess.run([mmdc, '-i', f"{tmp}/diagram.mmd", '-o', target, '-b', 'white'], check=True)
        kept.append(file)
        alt = ' '.join(re.findall(r'^\s*acc(?:Title|Descr):\s*(.+)$', source, re.M)) or 'Diagram'
        url = f"{BASE}diagrams/{file}"
        return f"[![{alt.replace('[', '(').replace(']', ')')}]({url})]({url})\n"
    md = re.sub(r'^```mermaid\n([\s\S]*?)^```\n', rep, md, flags=re.M)
    for old in glob.glob(os.path.join(DIAGRAMS, f"{name}-{'[0-9a-f]' * 8}.svg")):
        if os.path.basename(old) not in kept: os.remove(old)
    return md

def demote(text):
    # H3 -> H2 etc. for a section body, so page headings start at H2
    fence=False; out=[]
    for line in text.split('\n'):
        if line.startswith('```'): fence = not fence
        if not fence and re.match(r'^#{3,6} ', line): line = line[1:]
        out.append(line)
    return '\n'.join(out)

for path, title, desc, parts in pages:
    chunks = []
    for s, h in parts:
        b = body_of(s, h)
        if s == 'R' and h is None:
            b = re.sub(r'^# .*\n', '', b)
        if s == 'G' and h is None:
            b = re.sub(r'^# .*\n', '', b); b = "## How the guide is organised\n" + b
        if s == 'C':
            b = b  # keep ## version headings
        elif h is not None:
            b = demote(b)
            if len(parts) > 1: b = f"## {h}\n" + b
        chunks.append(fix_links(b, 'R' if s == 'C' else s))
    md = diagrams(asides(titlecase_headings('\n\n'.join(c.strip() for c in chunks) + '\n')), path)
    title = titlecase(title)
    fp = f"{out}/{path}.md"; os.makedirs(os.path.dirname(fp), exist_ok=True)
    fm = '---\ntitle: ' + json.dumps(title) + '\ndescription: ' + json.dumps(desc) + '\n---\n\n'
    open(fp, 'w').write(fm + md)

missing = [(k) for k in list(G) + list(R) if k and ((('G',k) not in used) and (('R',k) not in used))]
print("sections not placed:", [k for k in G if k and ('G',k) not in used], [k for k in R if k and ('R',k) not in used])

# Package facts and the latest release, for the landing page (badges and "What's new").
data_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'data')  # site/src/data; os.makedirs(data_dir, exist_ok=True)
pkg = json.load(open(first(f"{src}/package.json", f"{src}/package/package.json")))
meta = {
    "version": pkg["version"],
    "license": pkg.get("license", ""),
    "author": pkg.get("author", ""),
    "capacitor": pkg.get("peerDependencies", {}).get("@capacitor/core", ""),
    "repository": re.sub(r'^git\+|\.git$', '', pkg.get("repository", {}).get("url", "")),
}
json.dump(meta, open(os.path.join(data_dir, "meta.json"), "w"), indent=2)
rel = [s for s in sections(re.sub(r'^# Changelog\s*\n', '', changelog)) if s[0] and not s[0].lower().startswith('unreleased')]
if rel:
    title, body = rel[0]
    meta["released"] = title
    json.dump(meta, open(os.path.join(data_dir, "meta.json"), "w"), indent=2)
    open(os.path.join(data_dir, "latest-release.md"), "w").write(fix_links(body.strip(), 'R') + "\n")
print("meta:", meta)
