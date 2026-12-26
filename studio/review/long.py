"""Small copies of the long videos, for the review page.
    python3 review/long.py <out/long> <site folder> [teasers.zip]
Makes l/long.json (titles, descriptions, scripts), and for each video l/01.mp4 (a small copy), l/01.webp (its thumbnail)
and l/01.json (its pages as pictures). With the teasers' zip, also l/01-short.mp4 and .webp, matched by date.
"""
import base64, io, json, os, subprocess, sys, zipfile
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from glob import glob
from PIL import Image

src, site = sys.argv[1:3]
teasers = sys.argv[3] if len(sys.argv) > 3 else ''
os.makedirs(f'{site}/l', exist_ok=True)


def small(source, to, size, crf, sound, data=None):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-threads', '1', '-i', source, '-vf', f'scale={size}:flags=bicubic,fps=24', '-c:v', 'libx264', '-threads', '1',
                    '-preset', 'faster', '-crf', str(crf), '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', sound, '-ac', '1', '-movflags', '+faststart', '-f', 'mp4', f'{to}.part'], check=True, input=data)
    os.rename(f'{to}.part', f'{to}.mp4')


def one(d):
    n = int(os.path.basename(d))
    to = f'{site}/l/{n:02d}'
    Image.open(f'{d}/thumbnail.jpg').convert('RGB').resize((768, 432), Image.LANCZOS).save(f'{to}.webp', quality=78, method=5)
    pages = []
    for c in sorted(glob(f'{d}/cards/*.jpg')):
        buf = io.BytesIO()
        Image.open(c).convert('RGB').resize((640, 360), Image.LANCZOS).save(buf, 'WEBP', quality=68, method=5)
        pages.append('data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode())
    with open(f'{to}.json', 'w') as f:
        json.dump(pages, f, separators=(',', ':'))
    if not os.path.exists(f'{to}.mp4') or os.path.getmtime(f'{to}.mp4') < os.path.getmtime(f'{d}/video.mp4'):
        small(f'{d}/video.mp4', to, '960:540', 33, '64k')
    return json.load(open(f'{d}/facts.json'))


def short(job):
    n, folder, p = job
    to = f'{site}/l/{n:02d}-short'
    with zipfile.ZipFile(teasers) as z:
        cover, video = z.read(folder + p['cover']), z.read(folder + p['media'][0])
    Image.open(io.BytesIO(cover)).convert('RGB').resize((324, 576), Image.LANCZOS).save(f'{to}.webp', quality=78, method=5)
    small('pipe:0', to, '432:768', 32, '48k', video)
    return n, {'t': p['title'], 'cap': p['caption'], 'sec': round(p['seconds'])}


if __name__ == '__main__':
    done = [d for d in sorted(glob(f'{src}/[0-9]*')) if os.path.exists(f'{d}/video.mp4')]
    with ProcessPoolExecutor(os.cpu_count()) as pool:
        rows = list(pool.map(one, done))
        if teasers:
            with zipfile.ZipFile(teasers) as z:
                index = next(n for n in z.namelist() if n.endswith('/pack.json'))
                posts = json.loads(z.read(index))['posts']
            name = lambda p: f'{date.fromisoformat(p["date"]):%B} {date.fromisoformat(p["date"]).day}'  # as in facts.json: January 24
            by_day = {name(p): p for p in posts}
            for n, s in pool.map(short, [(r['n'], index[:-len('pack.json')], by_day[r['d']]) for r in rows if r['d'] in by_day]):
                next(r for r in rows if r['n'] == n)['s'] = s
    with open(f'{site}/l/long.json', 'w') as f:
        json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(rows)} long videos, {sum("s" in r for r in rows)} teasers, {sum(os.path.getsize(f) for f in glob(site + "/l/*")) / 1048576:.0f} MB')
