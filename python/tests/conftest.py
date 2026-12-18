import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'py'))

import tempfile

# where the runtime runner writes project files when tested under CPython
os.environ.setdefault('SNAP_PYTHON_PROJECT',
                      os.path.join(tempfile.mkdtemp(), 'project'))
