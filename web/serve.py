"""Serves build/site on 127.0.0.1 and compiles with the local pdflatex, the package preloaded in a format."""
import base64, json, os, re, subprocess, sys, tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
ROOT, BASE, SITE = os.getcwd(), '/fancyqr/', os.path.abspath('build/site')
FORMAT = os.path.abspath('build/format')
ENV = {**os.environ, 'TEXINPUTS': ROOT + ':', 'extra_mem_top': '20000000', 'extra_mem_bot': '20000000', 'openin_any': 'p'}
PREAMBLE = r'\documentclass[border=0pt]{standalone}\usepackage{fancyqr,graphicx}'


def tex(folder, *args):
    return subprocess.run(['pdflatex', '-interaction=nonstopmode', '-halt-on-error', *args], cwd=folder, env=ENV,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60)


def build_format():
    sources = [os.path.join(ROOT, f) for f in os.listdir(ROOT) if f.endswith(('.sty', '.code'))]
    made = FORMAT + '/page.fmt'
    if os.path.exists(made) and os.path.getmtime(made) > max(map(os.path.getmtime, sources)):
        return
    os.makedirs(FORMAT, exist_ok=True)
    done = tex(FORMAT, '-ini', '-jobname=page', '&pdflatex ' + PREAMBLE + r'\csname endofdump\endcsname\dump')
    if done.returncode:
        raise RuntimeError(done.stdout.decode(errors='replace'))


class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        return super().translate_path('/' + path[len(BASE):] if path.startswith(BASE) else '/missing')

    def answer(self, status, kind, body):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != BASE + 'compile' or self.headers['Origin'] != f'http://{self.headers["Host"]}' \
                or self.headers['Host'] not in (f'127.0.0.1:{PORT}', f'localhost:{PORT}'):
            return self.send_error(403)
        main, *others = json.loads(self.rfile.read(int(self.headers['Content-Length'])))['resources']
        source = re.sub(r'\\(documentclass|usepackage)(\[[^\]]*\])?\{[^}]*\}', '', main['content'])
        with tempfile.TemporaryDirectory() as folder:
            with open(folder + '/main.tex', 'w', encoding='utf-8') as file:
                file.write(source)
            for image in (r for r in others if r['path'] == 'image.png'):
                with open(folder + '/image.png', 'wb') as file:
                    file.write(base64.b64decode(image['file']))
            build_format()
            done = tex(folder, '-fmt=' + FORMAT + '/page', 'main.tex')
            if done.returncode:
                log = json.dumps({'log_files': {'main': done.stdout.decode(errors='replace')}})
                return self.answer(400, 'application/json', log.encode())
            with open(folder + '/main.pdf', 'rb') as file:
                self.answer(200, 'application/pdf', file.read())

    def log_message(self, *_):
        pass


build_format()
print(f'http://127.0.0.1:{PORT}{BASE}', flush=True)
ThreadingHTTPServer(('127.0.0.1', PORT), partial(Handler, directory=SITE)).serve_forever()
