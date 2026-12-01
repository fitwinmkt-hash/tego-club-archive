"""Render TEGO's one-shot homepage GIF from its transparent wordmark.

Requires Pillow. Usage: python scripts/render-opening.py public/assets/tego-intro.webp public/assets/tego-opening.gif
"""

import argparse
import math
from pathlib import Path

from PIL import Image, ImageChops

FRAME_MS = 30
FLIGHT_END = 420
WORD_START = 480
LETTER_STAGGER = 25
LETTER_DURATION = 270
TAGLINE_START = 810
SETTLED_MS = 1020
HOLD_MS = 360
WHITE = (255, 255, 255)


def progress(time, start, duration):
    return min(1, max(0, (time - start) / duration))


def isolate(sprite, mask):
    result = sprite.copy()
    result.putalpha(ImageChops.multiply(sprite.getchannel("A"), mask))
    return result


def place(canvas, sprite, x, y, opacity=1):
    alpha = sprite.getchannel("A")
    if opacity < 1:
        alpha = alpha.point(lambda value: round(value * opacity))
    canvas.paste(sprite, (round(x), round(y)), alpha)


def render(source, destination):
    mark = Image.open(source).convert("RGBA")
    if mark.size != (1101, 398):
        raise ValueError("Expected the original 1101 × 398 TEGO intro wordmark")
    red, green, _, _ = mark.split()
    gold_mask = ImageChops.subtract(red, green).point(lambda difference: 255 if difference else 0)
    gold = isolate(mark, gold_mask)
    lettering = isolate(mark, ImageChops.invert(gold_mask))
    ball_box = gold.getbbox()
    ball = gold.crop(ball_box)
    center_x, center_y = 1004, 95
    origin_x, origin_y = center_x - ball_box[0], center_y - ball_box[1]

    # Separate each original glyph to give the word a single, tightly staggered arrival.
    top, baseline = 119, 311
    letter_edges = (0, 235, 476, 715, 936)
    letters = [(left, lettering.crop((left, top, right, baseline)))
               for left, right in zip(letter_edges, letter_edges[1:])]
    tagline = lettering.crop((145, 355, 837, 398))

    settled = Image.new("RGB", mark.size, WHITE)
    place(settled, mark, 0, 0)
    palette = settled.quantize(colors=192, dither=Image.Dither.NONE)
    white_index = palette.getpixel((0, 0))

    def frame(time):
        canvas = Image.new("RGB", mark.size, WHITE)
        # A short rise through the baseline preserves clean horizontal cuts on each glyph.
        for index, (left, glyph) in enumerate(letters):
            phase = progress(time, WORD_START + index * LETTER_STAGGER, LETTER_DURATION)
            offset = round(glyph.height * (1 - phase) ** 2.8)
            if offset < glyph.height:
                visible = glyph.crop((0, 0, glyph.width, glyph.height - offset))
                place(canvas, visible, left, top + offset)

        phase = progress(time, TAGLINE_START, SETTLED_MS - TAGLINE_START)
        if phase:
            opacity = phase * phase * (3 - 2 * phase)
            place(canvas, tagline, 145, 355 + 9 * (1 - phase) ** 2, opacity)

        if time >= FLIGHT_END:
            place(canvas, ball, ball_box[0], ball_box[1])
        else:
            phase = progress(time, 0, FLIGHT_END)
            arrival = 1 - (1 - phase) ** 1.55
            arc = math.sin(math.pi * arrival)
            scale = .50 + .50 * arrival
            # Keep the original gold speed lines attached as the ball accelerates across.
            sx, sy = scale * (1 + .10 * arc), scale * (1 - .025 * arc)
            x = 20 + (center_x - 20) * arrival
            y = 171 + (center_y - 171) * arrival - 42 * arc
            moving_ball = ball.resize((round(ball.width * sx), round(ball.height * sy)),
                                      Image.Resampling.LANCZOS)
            place(canvas, moving_ball, x - origin_x * sx, y - origin_y * sy)
        return canvas

    def indexed(image):
        result = image.quantize(palette=palette, dither=Image.Dither.NONE)
        # Keep white exactly matched to the rest of the page after palette conversion.
        mask = image.convert("L").point(lambda value: 255 if value == 255 else 0)
        result.paste(white_index, mask=mask)
        return result

    frames = [indexed(frame(t)) for t in range(0, SETTLED_MS, FRAME_MS)]
    frames.append(indexed(settled))
    frames[0].save(destination, save_all=True, append_images=frames[1:],
                   duration=[FRAME_MS] * (len(frames) - 1) + [HOLD_MS],
                   disposal=1, optimize=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wordmark", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    render(args.wordmark, args.output)
