"""Python → blocks → Python, and blocks → Python → blocks."""

import pytest

from snap_python import to_blocks, to_python
from helpers import body, dedent, roundtrip

CANONICAL = {
    'motion': '''
        move(10)
        turn_right(15)
        go_to(0, 0)
        point_in_direction(90)
        ''',
    'looks_and_pen': '''
        say('Hello!', 2)
        think('Hmm')
        set_size(50)
        pen_down()
        set_pen_color(rgb(255, 0, 0))
        set_pen_size(3)
        stamp()
        pen_up()
        ''',
    'variables_and_arithmetic': '''
        x = 1 + 2 * 3
        x += 1
        x -= 2
        y = (x - 1) / 2 ** 3 % 5
        z = -x
        w = 7 // 2
        ''',
    'conditions': '''
        if x > 1 and y < 2 or not z:
            move(1)
        elif x == 0:
            move(2)
        else:
            move(3)
        ok = 1 <= x <= 10
        ''',
    'loops': '''
        for _ in range(4):
            move(1)
        for i in range(1, 11):
            print(i)
        for i in range(10):
            print(i)
        for item in items:
            print(item)
        while not is_touching('edge'):
            move(1)
        while x < 10:
            x += 1
        while True:
            move(1)
        ''',
    'lists': '''
        xs = [1, 2, 3]
        xs.append(4)
        xs.insert(0, 0)
        xs.pop()
        del xs[0]
        xs[1] = 5
        first = xs[0]
        last = xs[-1]
        n = len(xs)
        nth = xs[i]
        prev = xs[i - 1]
        rest = xs[1:]
        both = [*xs, *ys]
        cons = [0, *xs]
        found = 3 in xs
        empty = len(xs) == 0
        nums = list(range(1, 6))
        ''',
    'comprehensions_and_lambdas': '''
        doubled = [n * 2 for n in xs]
        evens = [n for n in xs if n % 2 == 0]
        squares = [n * n for n in range(10) if n > 2]
        add = lambda a, b: a + b
        total = functools.reduce(lambda a, b: a + b, xs)
        first_big = next((n for n in xs if n > 10), '')
        print(add(1, 2))
        ''',
    'strings': '''
        name = input('What is your name?')
        greeting = f'Hello, {name}!'
        joined = str(a) + str(b)
        words = sentence.split()
        parts = line.split(',')
        rows = text.splitlines()
        code = ord('a')
        ''',
    'math': '''
        a = math.sqrt(2)
        b = math.sin(math.radians(30))
        c = math.degrees(math.atan(1))
        d = abs(x)
        e = round(x)
        f = random.randint(1, 6)
        g = random.choice(xs)
        h = min(a, b)
        ''',
    'custom_blocks': '''
        def square(size):
            for _ in range(4):
                move(size)
                turn_right(90)

        def double(x):
            return x * 2

        def countdown(n):
            k = n
            while k > 0:
                say(k, 1)
                k -= 1
            return

        square(double(25))
        ''',
    'events': '''
        score = 0

        @when_flag_clicked
        def on_green_flag():
            global score
            score = 0
            go_to(0, 0)

        @when_key_pressed('space')
        def on_key_space():
            change_y_by(10)

        @when_i_receive('game over')
        def on_message_game_over():
            stop('all')

        @when_i_am('clicked')
        def on_clicked():
            say('Ouch!', 1)

        @when_i_start_as_clone
        def on_clone_start():
            hide()
        ''',
    'warp_and_rings': '''
        with warp():
            for _ in range(100):
                move(1)
        f = lambda: move(10)
        f()
        ''',
    'opaque_python': '''
        class Point:

            def __init__(self, x, y):
                self.x = x  # a comment survives
                self.y = y

        try:
            move(1)
        except Exception as error:
            print(error)
        p = {'a': 1}
        ''',
}


@pytest.mark.parametrize('name', sorted(CANONICAL))
def test_canonical_python_roundtrips_exactly(name):
    src = dedent(CANONICAL[name])
    out = roundtrip(src)
    assert body(out).strip() == src.strip()


@pytest.mark.parametrize('name', sorted(CANONICAL))
def test_blocks_are_stable_after_one_roundtrip(name):
    """py → blocks → py → blocks yields the same blocks again."""
    src = dedent(CANONICAL[name])
    first = to_blocks(src).xml
    second = to_blocks(to_python(first)).xml
    assert first == second


def test_header_lists_used_modules():
    out = roundtrip('a = math.sqrt(random.randint(1, 4))\n')
    assert out.startswith('from snap import *\nimport math\nimport random\n')


def test_empty_program():
    assert to_python(to_blocks('').xml) == 'from snap import *\n'


def test_variables_come_first():
    src = dedent('''
        score = 0
        lives = 3

        move(score)
        ''')
    assert body(roundtrip(src)).strip() == src.strip()


def test_non_canonical_input_converges():
    """Python that isn't in the canonical (ast.unparse) style converges
    after one round trip and is stable from then on."""
    src = dedent('''
        import turtle
        turtle.forward(100)   # a comment
        x = "double quotes"
        ''')
    once = roundtrip(src)
    twice = to_python(to_blocks(once).xml)
    assert once == twice
    assert "x = 'double quotes'" in once
