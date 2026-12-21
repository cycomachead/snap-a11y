---
title: "The snap module: every block as Python"
short_title: Block by block
---

Each block of Snap<em>!</em>'s palette has a spelling in Python. Most are
functions of the `snap` module — which every document of a project can
use without importing it — and some are Python's own syntax. This table is
generated from the block map the translation itself uses
(`libraries/python/blockmap.js`), by `npm run docs:reference` in
`tests/`.

In the examples `a`, `b`, `c` stand for whatever is put into an empty
slot; other values are the block's defaults.

:::{note}
The functions act on the sprite the code belongs to. To address another
one: `Sprite("name").move(10)`.
:::

## Scripts and their hat blocks

A script is a function; its hat block is a decorator. A script without
a hat is `@script`. See [](blocks-and-code.md).

| Hat block | Decorator |
| --- | --- |
| when ⚑ clicked | `@when_flag_clicked` |
| when [ ▾] key pressed ( ) ◂▸ | `@when_key_pressed` |
| when I am [ ▾] | `@when_i_am` |
| when I receive [ ▾] ( ) ◂▸ | `@when_i_receive` |
| when ⟨ ⟩ | `@when` |
| when ⟨ ⟩ | `@when_event` |
| when I start as a clone | `@when_i_start_as_a_clone` |
| when [ ▾] is edited ( ) ◂▸ | `@when_edited` |
| when slot [ ▾] signals [ ▾] | `@when_slot_signals` |

## Motion

| Block | Python |
| --- | --- |
| move ( ) steps | `move(10)` |
| turn ↻ ( ) degrees | `turn_right(15)` |
| turn ↺ ( ) degrees | `turn_left(15)` |
| point in direction ( ) | `point_in_direction(90)` |
| point towards [ ▾] | `point_towards("mouse-pointer")` |
| go to x: ( ) y: ( ) | `go_to(0, 0)` |
| go to [ ▾] | `go_to("random position")` |
| glide ( ) secs to x: ( ) y: ( ) | `glide(1, 0, 0)` |
| change x by ( ) | `change_x(10)` |
| set x to ( ) | `set_x(0)` |
| change y by ( ) | `change_y(10)` |
| set y to ( ) | `set_y(0)` |
| if on edge, bounce | `if_on_edge_bounce()` |
| position | `position()` |
| x position | `x_position()` |
| y position | `y_position()` |
| direction | `direction()` |

## Looks

| Block | Python |
| --- | --- |
| switch to costume [ ▾] | `switch_to_costume("")` |
| next costume | `next_costume()` |
| costume # | `costume_number()` |
| [ ▾] of costume [ ▾] | `costume_attribute("width", "current")` |
| new costume (☰) width ( ) height ( ) | `new_costume([], a, b)` |
| stretch [ ▾] x: ( ) y: ( ) % | `stretch_costume("current", 100, 50)` |
| skew [ ▾] to ( ) degrees ( ) % | `skew_costume("current", 0, 50)` |
| say ( ) for ( ) secs | `say("Hello!", 2)` |
| say ( ) | `say("Hello!")` |
| think ( ) for ( ) secs | `think("Hmm...", 2)` |
| think ( ) | `think("Hmm...")` |
| change [ ▾] effect by ( ) | `change_effect("ghost", 25)` |
| set [ ▾] effect to ( ) | `set_effect("ghost", 0)` |
| [ ▾] effect | `effect("ghost")` |
| clear graphic effects | `clear_effects()` |
| change size by ( ) | `change_size(10)` |
| set size to ( ) % | `set_size(100)` |
| size | `size()` |
| show | `show()` |
| hide | `hide()` |
| shown? | `shown()` |
| go to [ ▾] layer | `go_to_layer("front")` |
| go back ( ) layers | `go_back(1)` |
| save [ ▾] as costume named ( ) | `save_as_costume("pen trails", "screenshot")` |
| wardrobe | `my_attribute("costumes")` |
| alert ( ) ◂▸ | `alert(a)` |
| console log ( ) ◂▸ | `console_log(a)` |

## Sound

| Block | Python |
| --- | --- |
| play sound [ ▾] | `play_sound("")` |
| play sound [ ▾] until done | `play_sound_until_done("")` |
| play sound [ ▾] at ( ) Hz | `play_sound_at_rate("", 44100)` |
| stop all sounds | `stop_all_sounds()` |
| [ ▾] of sound [ ▾] | `sound_attribute("duration", "")` |
| new sound (☰) rate ( ) Hz | `new_sound([], 44100)` |
| rest for ( ) beats | `rest(0.2)` |
| play note ( ) for ( ) beats | `play_note(60, 0.5)` |
| play ( ) Hz for ( ) secs | `play_frequency(440, 2)` |
| set instrument to ( ) | `set_instrument(1)` |
| change tempo by ( ) | `change_tempo(20)` |
| set tempo to ( ) bpm | `set_tempo(60)` |
| tempo | `tempo()` |
| change volume by ( ) | `change_volume(10)` |
| set volume to ( ) % | `set_volume(100)` |
| volume | `volume()` |
| change balance by ( ) | `change_balance(10)` |
| set balance to ( ) | `set_balance(0)` |
| balance | `balance()` |
| play frequency ( ) Hz | `play_frequency(440)` |
| stop frequency | `stop_frequency()` |
| jukebox | `my_attribute("sounds")` |

## Pen

| Block | Python |
| --- | --- |
| clear | `clear()` |
| pen down | `pen_down()` |
| pen up | `pen_up()` |
| pen down? | `is_pen_down()` |
| set pen color to (■) | `set_pen_color(rgb(145, 26, 68))` |
| set pen [ ▾] to ( ) | `set_pen("hue", 50)` |
| change pen [ ▾] by ( ) | `change_pen("hue", 10)` |
| pen [ ▾] | `pen_attribute("hue")` |
| set background color to (■) | `set_background_color(rgb(145, 26, 68))` |
| set background [ ▾] to ( ) | `set_background("hue", 50)` |
| change background [ ▾] by ( ) | `change_background("hue", 10)` |
| change pen size by ( ) | `change_pen_size(1)` |
| set pen size to ( ) | `set_pen_size(1)` |
| stamp | `stamp()` |
| fill | `fill()` |
| write ( ) size ( ) | `write("Hello!", 12)` |
| pen trails | `pen_trails()` |
| pen vectors | `pen_vectors()` |
| paste on [ ▾] | `paste_on("")` |
| cut from [ ▾] | `cut_from("")` |
| [ ▾] on [ ▾] | `draw_on("paint", "Stage")` |
| color (■) | `color(rgb(145, 26, 68))` |
| [ ▾] of color (■) | `color_attribute("hue", rgb(145, 26, 68))` |
| new color ( ) ◂▸ | `new_color(0)` |

## Control

| Block | Python |
| --- | --- |
| zip (λ) inputs: ( ) ( ) leaf-rank ( ) ( ) ( ) leaf-rank ( ) | `hyper_zip(lambda: None, a, b, c, d)` |
| message | `message()` |
| broadcast [ ▾] ( ) ◂▸ | `broadcast("")` |
| broadcast [ ▾] ( ) ◂▸ and wait | `broadcast_and_wait("")` |
| request [ ▾] ( ) ◂▸ | `request("")` |
| wait ( ) secs | `wait(1)` |
| wait until ⟨ ⟩ | `wait_until(lambda: a)` |
| forever [ … ] | `while True:`<br>`    pass` |
| repeat ( ) [ … ] | `for _ in range(10):`<br>`    pass` |
| repeat until ⟨ ⟩ [ … ] | `while not a:`<br>`    pass` |
| for (name) = ( ) to ( ) [ … ] | `for i in range(1, 11):`<br>`    pass` |
| if ⟨ ⟩ [ … ] ( ) ◂▸ | `if a:`<br>`    pass` |
| if ⟨ ⟩ [ … ] else [ … ] | `if a:`<br>`    pass`<br>`else:`<br>`    pass` |
| if ⟨ ⟩ then ( ) else ( ) | `b if a else c` |
| stop [ ▾] | `stop("all")` |
| run (λ) ( ) ◂▸ | `run(lambda: None)` |
| launch (λ) ( ) ◂▸ | `launch(lambda: None)` |
| call (λ) ( ) ◂▸ | `call(lambda: None)` |
| report ( ) | `a` |
| run (λ) w/continuation | `run_with_continuation(lambda: None)` |
| call (λ) w/continuation | `call_with_continuation(lambda: None)` |
| tell [ ▾] to (λ) ( ) ◂▸ | `tell("", lambda: None)` |
| ask [ ▾] for (λ) ( ) ◂▸ | `ask_for("", lambda: None)` |
| create a clone of [ ▾] | `create_clone("myself")` |
| a new clone of [ ▾] | `new_clone("myself")` |
| delete this clone | `delete_this_clone()` |
| define (name) ( ) (λ) | `define_block("block", a, lambda: None)` |
| set [ ▾] of block (λ) to ( ) | `set_block_attribute("label", lambda: None, a)` |
| delete block (λ) | `delete_block(lambda: None)` |
| [ ▾] of block (λ) | `block_attribute("definition", lambda: None)` |
| this [ ▾] | `this("script")` |
| set slot [ ▾] to ( ) | `set_slot("", a)` |
| pause all | `pause_all()` |
| switch to scene [ ▾] ( ) ◂▸ | `switch_to_scene("next")` |
| pipe ( ) ( ) ◂▸ | `pipe(a, lambda: None)` |
| new process (λ) ( ) ◂▸ | `new_process(lambda: None)` |
| [ ▾] of process ( ) | `process_attribute("script", None)` |
| is process ( ) [ ▾] ? | `is_process(None, "running")` |
| [ ▾] process ( ) | `change_process("pause", None)` |

## Sensing

| Block | Python |
| --- | --- |
| touching [ ▾] ? | `touching("mouse-pointer")` |
| touching (■) ? | `touching_color(rgb(145, 26, 68))` |
| color (■) is touching (■) ? | `color_is_touching(rgb(145, 26, 68), rgb(255, 230, 0))` |
| [ ▾] at [ ▾] | `aspect_at("hue", "mouse-pointer")` |
| stack size | `stack_size()` |
| frames | `frames()` |
| yields | `yields()` |
| processes | `processes()` |
| ask ( ) and wait | `input("what's your name?")` |
| answer | `answer()` |
| mouse position | `mouse_position()` |
| mouse x | `mouse_x()` |
| mouse y | `mouse_y()` |
| mouse down? | `mouse_down()` |
| key [ ▾] pressed? | `key_pressed("space")` |
| [ ▾] to [ ▾] | `relation_to("distance", "mouse-pointer")` |
| reset timer | `reset_timer()` |
| timer | `timer()` |
| [ ▾] of [ ▾] | `attribute_of("costume #", "")` |
| object [ ▾] | `get_object("myself")` |
| url ( ) | `url("snap.berkeley.edu")` |
| set [ ▾] to ⟨ ⟩ | `set_setting("video capture", a)` |
| is [ ▾] on? | `setting("turbo mode")` |
| current [ ▾] | `current("date")` |
| my [ ▾] | `my_attribute("neighbors")` |
| microphone [ ▾] | `microphone("volume")` |
| set video transparency to ( ) | `set_video_transparency(50)` |
| video [ ▾] on [ ▾] | `video("motion", "myself")` |

## Operators

| Block | Python |
| --- | --- |
| ( ) + ( ) ◂▸ | `a + b` |
| ( ) − ( ) | `a - b` |
| ( ) × ( ) ◂▸ | `a * b` |
| ( ) / ( ) | `a / b` |
| round ( ) | `round(a)` |
| [ ▾] of ( ) | `sqrt(10)` |
| ( ) ^ ( ) | `a ** b` |
| ( ) mod ( ) | `a % b` |
| atan2 ( ) ÷ ( ) | `atan2(a, b)` |
| ( ) min ( ) ◂▸ | `min(a, b)` |
| ( ) max ( ) ◂▸ | `max(a, b)` |
| pick random ( ) to ( ) | `pick_random(1, 10)` |
| ( ) = ( ) ◂▸ | `a == b` |
| ( ) ≠ ( ) ◂▸ | `a != b` |
| ( ) < ( ) ◂▸ | `a < b` |
| ( ) ≤ ( ) ◂▸ | `a <= b` |
| ( ) > ( ) ◂▸ | `a > b` |
| ( ) ≥ ( ) ◂▸ | `a >= b` |
| ( ) and ( ) ◂▸ | `a and b` |
| ( ) or ( ) ◂▸ | `a or b` |
| not ⟨ ⟩ | `not a` |
| ⟨ ⟩ | `True` |
| join ( ) ◂▸ | `join("hello ", "world")` |
| letter ( ) of ( ) | `letter(1, "world")` |
| [ ▾] of text ( ) | `len("world")` |
| unicode of ( ) | `ord("a")` |
| unicode ( ) as letter | `chr(65)` |
| is ( ) a ( ) ? | `is_a(5, "number")` |
| is ( ) identical to ( ) ◂▸ ? | `a is b` |
| split ( ) by ( ) | `split("hello world", " ")` |
| JavaScript function ( ( ) ◂▸ ) { ( ) } | `js_function([a], b)` |
| type of ( ) | `type_of(5)` |
| [ ▾] of ( ) | `text_function("encode URI", "Abelson & Sussman")` |
| compile (λ) for ( ) args | `compile_ring(lambda: None, 0)` |

## Variables

| Block | Python |
| --- | --- |
| set [ ▾] to ( ) | `set_variable("", 0)` |
| change [ ▾] by ( ) | `change_variable("", 1)` |
| show variable [ ▾] | `show_variable("")` |
| hide variable [ ▾] | `hide_variable("")` |
| inherit [ ▾] | `inherit("")` |

## Lists

| Block | Python |
| --- | --- |
| list ( ) ◂▸ | `[a]` |
| ( ) in front of (☰) | `[a, *[]]` |
| item ( ) of (☰) | `[][0]` |
| all but first of (☰) | `[][1:]` |
| [ ▾] of (☰) | `len([])` |
| (☰) contains ( ) | `"thing" in []` |
| is (☰) empty? | `is_empty([])` |
| index of ( ) in (☰) | `index_of("thing", [])` |
| add ( ) to (☰) | `[].append("thing")` |
| delete ( ) of (☰) | `del [][0]` |
| insert ( ) at ( ) of (☰) | `[].insert(0, "thing")` |
| replace item ( ) of (☰) with ( ) | `[][0] = "thing"` |
| numbers from ( ) to ( ) | `list(range(1, 11))` |
| append ( ) ◂▸ | `[*[], *[]]` |
| combinations ( ) ◂▸ | `combinations([], [])` |
| transpose (☰) | `list_attribute("transpose", [])` |
| reshape ( ) to ( ) ◂▸ | `reshape(a, 4, 3)` |
| map (λ) over (☰) | `map_over(lambda: None, [])` |
| map (λ) over (☰) | `blitz_map(lambda: None, [])` |
| keep items (λ) from (☰) | `keep_from(lambda: None, [])` |
| keep items (λ) from (☰) | `blitz_keep(lambda: None, [])` |
| find first item (λ) in (☰) | `find_first(lambda: None, [])` |
| find first item (λ) in (☰) | `blitz_find_first(lambda: None, [])` |
| combine (☰) using (λ) | `combine([], lambda: None)` |
| combine (☰) using (λ) | `blitz_combine([], lambda: None)` |
| for each (name) in (☰) [ … ] | `for item in []:`<br>`    pass` |
| show table (☰) | `show_table([])` |

## Other

| Block | Python |
| --- | --- |
| warp [ … ] | `with warp():`<br>`    pass` |
| script variables ( ) ◂▸ | `a = 0` |
| map (λ) to [ ▾] ( ) | `map_to_code(lambda: None, "code", a)` |
| map [ ▾] to code ( ) | `map_value_to_code("String", "<#1>")` |
| map [ ▾] of [ ▾] to code ( ) | `map_list_to_code("", "", a)` |
| code of (λ) | `code_of(lambda: None)` |
| ⟨ ⟩ primitive [ ▾] | `primitive(True, "")` |
| extension [ ▾] ( ) ◂▸ | `extension("", a)` |
| extension [ ▾] ( ) ◂▸ | `extension("", a)` |
| arduino connected? | `arduino_connected()` |
| set digital pin ( ) to ⟨ ⟩ | `set_digital_pin_to(a, b)` |
| set pin ( ) to value ( ) | `set_pin_to_value(a, 128)` |
| set servo ( ) to ( ) | `set_servo_to(a, "clockwise")` |
| analog reading ( ) | `analog_reading(a)` |
| digital reading ( ) | `digital_reading(a)` |
