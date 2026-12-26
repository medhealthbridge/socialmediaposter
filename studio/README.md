# Content studio

Turns plain text into finished posts: narrated vertical videos, carousels, and single pictures, in one design (a carbon-copy receipt book). Everything runs on your own machine, so making more costs nothing. It is not part of the deployed app.

The posts themselves are **not in this repository**, because it is public. `year-1/`, `workbook/`, `out/`, `packs/` and the review page are ignored by git. Keep the zips somewhere safe.

## Set up

```sh
bash studio/setup.sh      # Debian or Ubuntu; installs into /opt/studio and renders a test
```

It needs Node 22, Python 3.12 and Playwright with Chromium.

## Make a pack

```sh
cd studio
node lint.mjs year-1/pack-01.txt                                  # wording, lengths, missing pieces
node sheet.mjs year-1/pack-01.txt /tmp/sheets                     # contact sheets, to look at every page
node measure.mjs year-1/pack-01.txt                               # words past their margin, or on top of each other
node render.mjs year-1/pack-01.txt --out out                      # only draws what changed since last time
node pack.mjs year-1/pack-01.txt --out out --to packs/weeks-01-04.zip
```

Then in the app: **Queue → Import / export → Add a content pack**. Posts go to the queue, or on dates you choose. Adding a pack never publishes anything, and adding it twice makes no copies.

Useful extras: `--only 1,9` renders just those posts, `--handle @yourname` prints your handle on every page, `--stills` skips the videos.

To check that the voice said what you wrote, feed the scripts to a speech recognizer. It prints the words that differ:

```sh
node lib/scripts.mjs year-1/pack-01.txt | /opt/studio/asr/bin/python check_audio.py out
```

## Writing posts

A file is a list of weeks, each with up to seven posts. The full format is at the top of `lib/parse.mjs`, and `test/kitchen-sink.txt` uses every kind of page.

```
## 1 | replies | The slow reply
=== mon video | She asked your price at 9:12
take: One sentence that stands on its own.
[chat] Heading shown on the page
< 9:12 | Hi! How much?
> 12:40 | Hi! It's $45.
v: She was ready. | Three hours passed.
cap: The caption, as long as you like.
tags: smallbusinesstips salonowner
src: Where a figure comes from, if you quote one
```

`v:` is what the narrator says, one part per row. Leave it out and the words on the page are read. Around a heading's words, `*this*` underlines, `^this^` circles and `~this~` strikes out in red pen.

**Posts for particular days**, like a short teaser for each long video: add `date: 2027-01-24` under the title. When every post in the file has one, the files are named by date and the app offers to put each post on its own day.

```sh
node pack.mjs year-1/teasers.txt --out out --to packs/teasers.zip --name "Teasers for the long videos"
```

| Format | Files | Size |
|---|---|---|
| `video` | an MP4, a tall cover, a picture for networks without video | 1080×1920, 30 fps |
| `slides` | one JPEG per page, up to 10 | 1080×1350 |
| `text`, `card` | one JPEG | 1080×1350 |
| long videos | an MP4, a thumbnail, captions and the texts | 1920×1080, 30 fps |

## A picture on every cover

Each post can have an object standing under its headline, cut out of its background, with a short note beside it in red pen. The object is on the first page and again on the last, and a page in between that has only a few words on it gets a close-up. A video that opens with a chat or a list gets a cover of its own in front, and the first frame of every video is that finished cover, because it's the frame most networks show before the video plays.

Put a `pictures.txt` next to your posts, one line for each post number:

```
1 | still waiting | A skeleton covered in cobwebs sitting on a stool, looking at a phone
2 | shh | A phone asleep in a tiny wooden bed | The reply *nobody sent*
3 | help! | =L1 | One chat, *one lost booking*
```

In order: the number, the note, what the picture shows (the image generator gets these words, and so do people using a screen reader), and words for the cover when the post opens with a chat or a list. `=L1` borrows the object of line L1.

```sh
node pictures/sheets.mjs year-1/pictures.txt plan.json   # six objects to a sheet, as requests for an image generator
python3 -I pictures/cut.py sheet.png 3 2 year-1/pictures 0001 0002 0003 0004 0005 0006   # cut a finished sheet into its objects
node sheet.mjs year-1/pack-01.txt look                   # see them on their pages
```

The pages place everything themselves: the words shrink a little until the picture is large, and neither the picture nor the note ever covers a word. `measure.mjs` checks that. A post without a line in the file looks as it did before.

For a long video, use its number with an L in front (`L1`): the object goes on its thumbnail and on the opening of the video, which looks the same. `L1/4 | | =7` puts the object of post 7 beside the big words on its fourth page. `node long/render.mjs year-1/long-01-03.txt --thumbs` draws only the thumbnails.

A close-up shows the upper part of something tall. If the lower end matters, add `"whole": true` to its .json file.

## Longer videos for YouTube

`long/` makes widescreen videos of five to eight minutes in the same design. The script format is at the top of `long/parse.mjs`, and `test/long.txt` is a short sample.

```sh
node long/check.mjs year-1/long-01-03.txt                          # titles, chapters, wording, sums
node long/render.mjs year-1/long-01-03.txt --cards                 # only the pictures and texts, to look at first
node long/render.mjs year-1/long-01-03.txt --only 1                # the video
node long/pack.mjs year-1/long-01-03.txt --to packs                # one zip for each finished video
```

Each video gets a folder in `out/long/` with everything YouTube asks for: `video.mp4`, `thumbnail.jpg`, `captions.srt`, `youtube.txt` (title, description with chapters, tags, a first comment to pin, and the steps for uploading) and `script.txt`. The words are on the screen as well, one line at a time, and `long/figures.mjs` writes spoken numbers as figures, so "forty five dollars" is shown as $45.

**In your own voice:** read `script.txt` aloud into your phone, in one go. If you stumble, stop and say the line again. Where it says YOUR TURN, tell a short story of your own: the picture waits, and what you said becomes its captions. Then:

```sh
node long/render.mjs year-1/long-01-03.txt --only 1 --mine my-recording.m4a
```

It finds every page in the recording, keeps your last try, shortens the long silences and times the pictures to you. It tells you what it changed, and what it couldn't find.

## Pictures for the page itself

A profile picture, the small mark YouTube puts on videos, and banners for Facebook, YouTube, X and LinkedIn. The words stay inside the part that phones don't cut off.

```sh
node brand/build.mjs --name "Your Page" --word page --line "What it's about, in one line" --out out/brand
```

## Before you post

- **The voice is made by a computer, and so are the pictures if you used an image generator.** Instagram, Facebook, Threads and TikTok want a label for that, and Instagram and Facebook stop recommending realistic AI posts without one. The app adds it to every post from a pack that needs it. If you post by hand, switch it on yourself.
- YouTube is likelier to pay for videos with a real voice. Every pack has the scripts in `000-video-scripts.txt`.

## Where the parts come from

| Part | From | Licence |
|---|---|---|
| Voice | Kokoro-82M, voice `af_heart` | Apache 2.0 |
| Music | written by `music.py`, played with FluidR3 GM | MIT (the instruments) |
| Type | Archivo, Covered By Your Grace | SIL Open Font License |
| Design and sounds | `page/`, `sound.py` | yours |
