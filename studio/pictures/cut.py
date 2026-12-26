"""Cuts a sheet of objects on a transparent background into one file per object.
    python3 -I pictures/cut.py <sheet.png> <columns> <rows> <out folder> <name> [<name> ...]
Names go left to right, top to bottom; "-" skips one. Each object is trimmed to its edges and saved as
<name>.webp, never enlarged, with <name>.json beside it: its size and a coarse map of where it is, so
the page can write a note in the empty space around it.
"""
import json, os, sys
from PIL import Image, ImageChops, ImageFilter

GRID, STEP, EDGE = 40, 8, 70


def pieces(alpha, cols, rows, join=3):
    """Every blob goes to the cell its middle is in: a spider on a thread or a loose balloon stays with its object.
    Worked out on a map eight times smaller, where things up to about 50 pixels apart count as one."""
    w, h = alpha.width // STEP, alpha.height // STEP
    solid = alpha.point(lambda v: 255 if v > 20 else 0)
    small = solid.resize((w, h), Image.BOX).point(lambda v: 255 if v > 12 else 0)
    near = small.filter(ImageFilter.MaxFilter(2 * join + 1)).load()
    px, seen, owner = small.load(), [[-1] * w for _ in range(h)], []
    for y0 in range(h):
        for x0 in range(w):
            if not near[x0, y0] or seen[y0][x0] >= 0:
                continue
            k, todo, n, sx, sy = len(owner), [(x0, y0)], 0, 0, 0
            seen[y0][x0] = k
            while todo:
                x, y = todo.pop()
                if px[x, y]:
                    n += 1; sx += x; sy += y
                for u, v in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                    if 0 <= u < w and 0 <= v < h and near[u, v] and seen[v][u] < 0:
                        seen[v][u] = k; todo.append((u, v))
            owner.append(min(rows - 1, int(sy / n / h * rows)) * cols + min(cols - 1, int(sx / n / w * cols)) if n > 6 else -1)
    masks = []
    for cell in range(cols * rows):
        m = Image.new('L', (w, h))
        m.putdata([255 if s >= 0 and owner[s] == cell else 0 for row in seen for s in row])
        masks.append(m.resize(alpha.size, Image.NEAREST))
    return masks, solid


def edges(im, mask, cw, ch):
    """An object that runs off the sheet or is chopped at its cell: that side fades out, so steam looks like steam,
    and it is reported, because a solid thing needs a new picture. A flat bottom stays: posts and legs simply stand."""
    a = ImageChops.multiply(im.getchannel('A'), mask)
    box, report = a.point(lambda v: 255 if v > 20 else 0).getbbox(), []
    for side, at, cell in (('left', box[0], cw), ('top', box[1], ch), ('right', box[2], cw), ('bottom', box[3], ch)):
        if abs(at - round(at / cell) * cell) > 7:
            continue
        across = side in ('left', 'right')
        line = at + 1 if side in ('left', 'top') else at - 2
        hits = a.crop((line, 0, line + 1, a.height) if across else (0, line, a.width, line + 1)).histogram()
        n = sum(hits[21:])
        if n < 20:
            continue
        report.append(f'{side} {n}px')
        if side == 'bottom':
            continue
        strip = Image.new('L', (EDGE, 1) if across else (1, EDGE))
        strip.putdata([int(255 * min(1, (k + 0.5) / EDGE) ** 1.5) for k in range(EDGE)])
        if side in ('right', 'bottom'):
            strip = strip.transpose(Image.FLIP_LEFT_RIGHT if across else Image.FLIP_TOP_BOTTOM)
        start = at if side in ('left', 'top') else at - EDGE
        ramp = Image.new('L', a.size, 255)
        ramp.paste(strip.resize((EDGE, a.height) if across else (a.width, EDGE)), (start, 0) if across else (0, start))
        mask = ImageChops.multiply(mask, ramp)
    return mask, report


def save(im, mask, to):
    a = ImageChops.multiply(im.getchannel('A'), mask)
    out = im.copy(); out.putalpha(a)
    cut = out.crop(a.point(lambda v: 255 if v > 20 else 0).getbbox())
    cut.save(f'{to}.webp', quality=92, alpha_quality=100, method=4)
    w, h = cut.size
    solid = cut.getchannel('A').point(lambda v: 255 if v > 20 else 0).filter(ImageFilter.MaxFilter(3)).resize((GRID, GRID), Image.BOX).load()
    with open(f'{to}.json', 'w') as f:
        json.dump({'w': w, 'h': h, 'map': [''.join('#' if solid[i, j] > 4 else '.' for i in range(GRID)) for j in range(GRID)]}, f)
    return w, h


if __name__ == '__main__':
    sheet, cols, rows, folder, *names = sys.argv[1:]
    cols, rows = int(cols), int(rows)
    os.makedirs(folder, exist_ok=True)
    im = Image.open(sheet).convert('RGBA')
    masks, solid = pieces(im.getchannel('A'), cols, rows)
    cw, ch = im.width / cols, im.height / rows
    for name, mask in zip(names, masks):
        if name == '-':
            continue
        if not ImageChops.multiply(mask, solid).getbbox():
            print(f'{name}: NOTHING IN ITS CELL'); continue
        mask, off = edges(im, mask, cw, ch)
        w, h = save(im, mask, f'{folder}/{name}')
        print(f'{name}: {w}x{h}' + (' TOUCHES ITS NEIGHBOR' if w > cw * 1.12 or h > ch * 1.12 else ' small' if max(w / cw, h / ch) < 0.5 else '') + (f' CUT OFF ({", ".join(off)})' if off else ''))
