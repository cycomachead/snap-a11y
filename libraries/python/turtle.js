/*

    turtle.js

    the JavaScript half of Python's turtle module

    written by the snap-a11y contributors

    Copyright (C) 2026 by the snap-a11y contributors

    This file is part of Snap!.

    Snap! is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as
    published by the Free Software Foundation, either version 3 of
    the License, or (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <http://www.gnu.org/licenses/>.


    what this is
    ------------
    py/turtle.py is Python's turtle graphics, written for the Snap! stage:
    a turtle is a sprite, a line is drawn by Snap!'s own pen. What that pen
    cannot do - fill a polygon, draw a dot, write upright text - is drawn
    here, straight onto the stage's pen trails. It ends up in the same
    layer as every other drawing, so "clear", the "pen trails" block and a
    picture of the stage treat it alike.

    Python reaches these functions as host.turtle.<name> (host is the
    scheduler, see scheduler.js).

    prerequisites:
    --------------
    needs scheduler.js, bridge.js

*/

/*global SnapPython, Point, SpriteMorph*/

/*jshint esversion: 11*/

(function () {
    'use strict';

    var scheduler = SnapPython.scheduler,
        turtle;

    if (scheduler.turtle) {return; } // loaded twice

    turtle = scheduler.turtle = {};

    turtle.stage = function () {
        return SnapPython.ide.stage;
    };

    turtle.context = function () {
        // the 2D context of the pen trails, and what turns stage
        // coordinates (origin in the middle, y up) into its own
        var stage = this.stage(),
            width = stage.dimensions.x,
            height = stage.dimensions.y;
        return {
            ctx: stage.penTrails().getContext('2d'),
            x: x => width / 2 + x,
            y: y => height / 2 - y
        };
    };

    turtle.changed = function () {
        var stage = this.stage();
        stage.cachedPenTrailsMorph = null;
        stage.changed();
    };

    turtle.fill = function (points, color, strokes) {
        // points: [x0, y0, x1, y1 ...] of a polygon in stage coordinates;
        // strokes: [x0, y0, x1, y1, size, color ...] the lines that were
        // drawn on the way round - they go on top of the filling again,
        // as they are in Python's turtle graphics
        var at = this.context(),
            ctx = at.ctx,
            i;
        points = Array.from(points);
        strokes = Array.from(strokes || []);
        if (points.length >= 6) {
            ctx.save();
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(at.x(points[0]), at.y(points[1]));
            for (i = 2; i < points.length; i += 2) {
                ctx.lineTo(at.x(points[i]), at.y(points[i + 1]));
            }
            ctx.closePath();
            ctx.fill('evenodd');
            ctx.restore();
        }
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (i = 0; i + 5 < strokes.length; i += 6) {
            ctx.lineWidth = strokes[i + 4];
            ctx.strokeStyle = strokes[i + 5];
            ctx.beginPath();
            ctx.moveTo(at.x(strokes[i]), at.y(strokes[i + 1]));
            ctx.lineTo(at.x(strokes[i + 2]), at.y(strokes[i + 3]));
            ctx.stroke();
        }
        ctx.restore();
        this.changed();
    };

    turtle.dot = function (x, y, diameter, color) {
        var at = this.context(),
            ctx = at.ctx;
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(at.x(x), at.y(y), Math.max(diameter, 1) / 2, 0, 2 * Math.PI);
        ctx.fill();
        ctx.restore();
        this.changed();
    };

    turtle.text = function (x, y, text, align, font, color) {
        // write text upright, its baseline at (x, y); answers its width
        var at = this.context(),
            ctx = at.ctx,
            width;
        ctx.save();
        ctx.font = font;
        ctx.textAlign = ['left', 'center', 'right'].includes(align) ?
            align : 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = color;
        ctx.fillText(String(text), at.x(x), at.y(y));
        width = ctx.measureText(String(text)).width;
        ctx.restore();
        this.changed();
        return width;
    };

    turtle.size = function () {
        var stage = this.stage();
        return [stage.dimensions.x, stage.dimensions.y];
    };

    turtle.setSize = function (width, height) {
        // turtle.setup(800, 600): the stage gets that size (within what
        // Snap! takes for a stage)
        var ide = SnapPython.ide,
            stage = this.stage(),
            extent = new Point(
                Math.max(240, Math.min(3000, Math.round(+width || 0))),
                Math.max(180, Math.min(3000, Math.round(+height || 0)))
            );
        if (!extent.eq(stage.dimensions)) {
            ide.setStageExtent(extent);
        }
        return this.size();
    };

    turtle.newSprite = function () {
        // a turtle of its own: a temporary sprite with Snap!'s arrow, the
        // one "a new clone of [Turtle sprite]" makes. It is gone when the
        // program is stopped or run again (stage.removeAllClones()).
        var stage = this.stage(),
            sprite = stage.newTurtleSprite();
        sprite.setCenter(stage.center());
        sprite.setHeading(90);
        return sprite;
    };

    turtle.remove = function (sprite) {
        if (sprite && sprite.isTemporary && sprite.parent) {
            sprite.destroy();
        }
    };

    turtle.isTemporary = function (sprite) {
        return !!(sprite && sprite.isTemporary);
    };

    turtle.isSprite = function (morph) {
        return morph instanceof SpriteMorph;
    };
}());
