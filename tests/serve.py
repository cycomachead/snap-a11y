#!/usr/bin/env python3
"""Static file server for the test suite (and local development).

Serves the repository root like ``python3 -m http.server``, plus:

* ``Cache-Control: no-store`` so edits are always picked up;
* for the Python mode (``/python.html`` and ``/python/...``) the
  cross-origin isolation headers that unlock ``SharedArrayBuffer``
  (``input()``, sensing, and Stop as a real ``KeyboardInterrupt``)::

      Cross-Origin-Opener-Policy: same-origin
      Cross-Origin-Embedder-Policy: credentialless

  Add ``?isolate=0`` to the page URL to get the page *without* them, to
  exercise the non-isolated fallbacks.

usage: python3 tests/serve.py [PORT] [--directory DIR] [--bind ADDR]
"""

import argparse
import functools
import http.server
import os
import socketserver
from urllib.parse import urlsplit, parse_qs

ISOLATED_PREFIXES = ('/python.html', '/python/')


class Handler(http.server.SimpleHTTPRequestHandler):

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, max-age=0')
        parts = urlsplit(self.path)
        wants_isolation = parse_qs(parts.query).get('isolate') != ['0']
        referer = self.headers.get('Referer', '')
        if 'isolate=0' in referer:
            wants_isolation = False
        if wants_isolation and parts.path.startswith(ISOLATED_PREFIXES):
            self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
            self.send_header('Cross-Origin-Embedder-Policy', 'credentialless')
        super().end_headers()

    def log_message(self, format, *args):
        if os.environ.get('SERVE_VERBOSE'):
            super().log_message(format, *args)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('port', nargs='?', type=int, default=8787)
    parser.add_argument('--directory', '-d',
                        default=os.path.join(os.path.dirname(__file__), '..'))
    parser.add_argument('--bind', '-b', default='127.0.0.1')
    args = parser.parse_args()
    handler = functools.partial(Handler,
                                directory=os.path.abspath(args.directory))
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer((args.bind, args.port),
                                         handler) as httpd:
        print('serving %s on http://%s:%d' % (args.directory, args.bind,
                                              args.port))
        httpd.serve_forever()


if __name__ == '__main__':
    main()
