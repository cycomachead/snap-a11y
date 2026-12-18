"""snap_python — translate between Snap! blocks and Python.

* :func:`to_blocks` — Python source → Snap! sprite bundle XML
  (:mod:`snap_python.py2snap`)
* :func:`to_python` — Snap! sprite bundle XML → Python source
  (:mod:`snap_python.snap2py`)

Pure standard-library Python: runs under CPython (tests, tools) and in
Pyodide (the browser's language worker) alike.
"""

from .py2snap import translate as to_blocks, Result, Diagnostic
from .snap2py import translate as to_python, script_to_python

__all__ = ['to_blocks', 'to_python', 'script_to_python', 'Result',
           'Diagnostic']
__version__ = '0.1.0'
