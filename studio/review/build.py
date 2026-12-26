"""Small previews of every rendered post, for the review page.
    python3 review/build.py <packs folder> <out folder> <site folder>
Reads the packs' own list (pack.json) from the zips, so what you review is what you post.
Makes: v/001.mp4 (a small copy of the video), w/01.webp (a week's seven thumbnails),
i/01.json (that week's covers, slides and pictures) and posts.json. Copy index.html in next to them.
"""
import base64, io, json, os, subprocess, sys, zipfile
from concurrent.futures import ProcessPoolExecutor
from glob import glob
from PIL import Image

packs, out, site = sys.argv[1:4]
posts = []
for z in sorted(glob(f'{packs}/weeks-*.zip')):
    with zipfile.ZipFile(z) as f:
        name = next(n for n in f.namelist() if n.endswith('/pack.json'))
        posts += json.loads(f.read(name))['posts']
for d in 'viw':
    os.makedirs(f'{site}/{d}', exist_ok=True)


def fit(path, w, h):
    return Image.open(path).convert('RGB').resize((w, h), Image.LANCZOS)


def data(path, w, h, quality=78):
    buf = io.BytesIO()
    fit(path, w, h).save(buf, 'WEBP', quality=quality, method=5)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()


def strip(paths, w, h, to, quality=78):
    if os.path.exists(to):
        return
    im = Image.new('RGB', (w * len(paths), h))
    for i, p in enumerate(paths):
        im.paste(fit(p, w, h), (i * w, 0))
    im.save(to, quality=quality, method=5)


def video(p):
    to = f"{site}/v/{p['no']:03d}.mp4"
    if not os.path.exists(to):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-threads', '1', '-i', f"{out}/{p['no']:04d}/video.mp4", '-vf', 'scale=720:1280:flags=bicubic,fps=24',
                        '-c:v', 'libx264', '-threads', '1', '-preset', 'faster', '-crf', '32', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
                        '-c:a', 'aac', '-b:a', '64k', '-ac', '1', '-movflags', '+faststart', '-f', 'mp4', f'{to}.part'], check=True)
        os.rename(f'{to}.part', to)


def pictures(p):
    src = f"{out}/{p['no']:04d}"
    if p['kind'] == 'video':
        return [data(f'{src}/cover.jpg', 540, 960)]
    if len(p['media']) > 1:
        return [data(f'{src}/{i + 1}.jpg', 720, 900) for i in range(len(p['media']))]
    return [data(f'{src}/1.jpg', 864, 1080, 82)]


def week(w):
    ps = [p for p in posts if p['week'] == w]
    strip([f"{out}/{p['no']:04d}/{'picture' if p['kind'] == 'video' else '1'}.jpg" for p in ps], 360, 450, f'{site}/w/{w:02d}.webp', 74)
    to = f'{site}/i/{w:02d}.json'
    if not os.path.exists(to):
        with open(f'{to}.part', 'w') as f:
            json.dump({p['no']: pictures(p) for p in ps}, f, separators=(',', ':'))
        os.rename(f'{to}.part', to)


if __name__ == '__main__':
    rows = [{'n': p['no'], 'w': p['week'], 'd': p['day'], 'k': p['kind'], 'o': p['topic'], 't': p['title'], 'c': p['caption'], 's': p['short'],
             **({'sec': round(p['seconds']), 'v': p['script']} if p['kind'] == 'video' else {'a': [p['alts'][m] for m in p['media']]})} for p in posts]
    with open(f'{site}/posts.json', 'w') as f:
        f.write('[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in rows) + '\n]\n')
    with ProcessPoolExecutor(os.cpu_count()) as pool:
        list(pool.map(week, sorted({p['week'] for p in posts})))
        videos = [p for p in posts if p['kind'] == 'video']
        for i, _ in enumerate(pool.map(video, videos), 1):
            if i % 26 == 0:
                print(f'{i} of {len(videos)} videos', flush=True)
    size = sum(os.path.getsize(f) for f in glob(f'{site}/*/*'))
    print(f'{len(posts)} posts, {len(glob(site + "/*/*"))} files, {size / 1048576:.0f} MB')
