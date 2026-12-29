# The "How to use" video

`node scripts/film/make.mjs` records the real app with made-up data, speaks the steps with an offline voice (or takes a recording), adds music and draws the film. It takes about 20 minutes and replaces the four files in `public/demo` and the chapter list, `src/ui/shell/demoChapters.json`. `--to some/folder` writes the video somewhere else, to look first.

It builds the app from the source as it is now, with one change: `account.ts` stands in for the account service, so signing in, sharing and Ask AI are filmed with made-up people and one prepared answer. The app draws and calculates everything itself, and the browser that records it can't reach the internet.

`scenes.json` is the storyboard. Each scene has a title (a chapter in the app), its `keys` (a few words shown beside the title: the text, the line, the seconds into it), its `lines` (what the captions say and, if that reads badly aloud, a second version for the voice) and its `actions`. An action starts `at` seconds from the start of a `line`; `zoom` and `then` are where the camera goes for it and after it, as a zoom or `[x, y, zoom]`. A `scroll` goes to the end of the page in that many `seconds`; it is recorded three times slower, to be smooth.

- After changing actions or the app: run it all. If something is not on the page, a picture of the page is kept.
- With a voice recorded elsewhere: `--narration voice.mp3`, one recording with every line of `scenes.json` in order and a short pause after each. `recorded.py` finds the lines and prints how fast each is spoken; one that stands out was cut in the wrong place. The film now in the app is spoken by "Chris" of [ElevenLabs](https://elevenlabs.io) (model Eleven v4), made on the free plan: it may not be used commercially and must be credited in the title, see `HowToUse.tsx`.
- After changing words: `--from voice`. Only timing or zoom: `--from compose`. The drawing in `film.html`: `--from render`.
- `node scripts/film/render.mjs 12 30.5` draws single stills at those seconds.

## The LinkedIn advert

`ad.html` draws a 30 second advert (1080 x 1350) from the same recordings, so `make.mjs` must have run once. `node scripts/film/render.mjs --page ad` writes `out/ad-video.mp4`; `ad_sound.py` writes its music and, given recordings of a voice, a second mix with it. The words are in `ad.html`, and every cut falls on a beat of `ad_sound.py`: change both together.

## Tools

They are kept outside the project, in `%LOCALAPPDATA%\odx-film` (or the folder named by the `ODX_FILM` variable), about 1 GB:

| Folder | What |
|---|---|
| `voice` | `kokoro-v1.0.onnx` and `voices-v1.0.bin`, from the [kokoro-onnx releases](https://github.com/thewh1teagle/kokoro-onnx/releases) (the Kokoro voice is Apache-2.0) |
| `ffmpeg` | `ffmpeg` and `ffprobe`, version 7 or newer, from [ffmpeg.org](https://ffmpeg.org/download.html) |
| `venv` | a Python 3.11+ environment with `pip install numpy soundfile soxr kokoro-onnx` |

It also needs Google Chrome and Node 22 or newer.
