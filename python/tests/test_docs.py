"""The generated reference chapter must match the mapping table."""

import os
import subprocess
import sys

ROOT = os.path.join(os.path.dirname(__file__), '..', '..')


def test_reference_chapter_is_up_to_date():
    generated = subprocess.run(
        [sys.executable, os.path.join(ROOT, 'python', 'py', 'tools',
                                      'gen_mapping_doc.py')],
        check=True, capture_output=True, text=True).stdout
    with open(os.path.join(ROOT, 'docs', 'python', 'manual',
                           'reference.md'), encoding='utf-8') as f:
        assert f.read() == generated, (
            'docs/python/manual/reference.md is stale: run '
            'python3 python/py/tools/gen_mapping_doc.py > '
            'docs/python/manual/reference.md')
