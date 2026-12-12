"""Serves build/site on 127.0.0.1 and compiles with the local pdflatex, the package preloaded in a format."""
import atexit, base64, json, os, queue, re, shutil, signal, subprocess, sys, tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
ROOT, BASE, SITE = os.getcwd(), '/fancyqr/', os.path.abspath('build/site')
FORMAT = os.path.abspath('build/format')
ENV = {**os.environ, 'TEXINPUTS': ROOT + ':', 'extra_mem_top': '20000000', 'extra_mem_bot': '20000000', 'openin_any': 'p'}
PREAMBLE = r'\documentclass[border=0pt]{standalone}\usepackage{fancyqr,graphicx}'


def tex(folder, *args):
    return subprocess.Popen(['pdflatex', '-halt-on-error', *args], cwd=folder, env=ENV, stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def build_format():
    sources = [os.path.join(ROOT, f) for f in os.listdir(ROOT) if f.endswith(('.sty', '.code'))]
    made = FORMAT + '/page.fmt'
    if os.path.exists(made) and os.path.getmtime(made) > max(map(os.path.getmtime, sources)):
        return False
    os.makedirs(FORMAT, exist_ok=True)
    done = tex(FORMAT, '-ini', '-jobname=page', '&pdflatex ' + PREAMBLE + r'\csname endofdump\endcsname\dump')
    log = done.communicate()[0]
    if done.returncode:
        raise RuntimeError(log.decode(errors='replace'))
    return True


class Compiler:
    """pdflatex, started ahead: it has loaded the format and reads main.tex after a line on stdin."""
    def __init__(self):
        self.folder = tempfile.mkdtemp()
        self.process = tex(self.folder, '-fmt=' + FORMAT + '/page', '-jobname=main',
                           r'\scrollmode\read16 to\x\nonstopmode\input main.tex ')

    def run(self, source, files):
        for name, content in files.items():
            with open(f'{self.folder}/{name}', 'wb') as file:
                file.write(content)
        with open(self.folder + '/main.tex', 'w', encoding='utf-8') as file:
            file.write(source)
        log = self.process.communicate(b'\n', timeout=60)[0].decode(errors='replace')
        if self.process.returncode:
            return None, log
        with open(self.folder + '/main.pdf', 'rb') as file:
            return file.read(), log

    def close(self):
        self.process.kill()
        self.process.communicate()
        shutil.rmtree(self.folder)


waiting = queue.SimpleQueue()


def compile_tex(source, files):
    if build_format():
        while not waiting.empty():
            waiting.get().close()
    compiler = Compiler() if waiting.empty() else waiting.get()
    waiting.put(Compiler())
    try:
        return compiler.run(source, files)
    finally:
        compiler.close()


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
        pdf, log = compile_tex(source, {'image.png': base64.b64decode(r['file']) for r in others if r['path'] == 'image.png'})
        if pdf is None:
            return self.answer(400, 'application/json', json.dumps({'log_files': {'main': log}}).encode())
        self.answer(200, 'application/pdf', pdf)

    def log_message(self, *_):
        pass


build_format()
waiting.put(Compiler())
atexit.register(lambda: waiting.empty() or waiting.get().close())
signal.signal(signal.SIGTERM, lambda *_: sys.exit())
print(f'http://127.0.0.1:{PORT}{BASE}', flush=True)
ThreadingHTTPServer(('127.0.0.1', PORT), partial(Handler, directory=SITE)).serve_forever()
