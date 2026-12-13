# The "How to use" video

`make.mjs` records the real app with made-up data, speaks the steps with an offline voice, adds music and draws the film. It replaces the three files in `public/demo`.

1. `npm run build`, then `npx vite preview --port 5199` in another window. Build the version people will see: the video shows whatever is built.
2. `node scripts/film/make.mjs` (several minutes). `--to some/folder` writes somewhere else, to look first.

To change the words or their timing, edit `scenes.json` and run with `--from voice`. To change the picture, edit `film.html` and run with `--from render`.

## Tools

They are kept outside the project, in `%LOCALAPPDATA%\odx-film` (or the folder named by the `ODX_FILM` variable), about 1 GB:

| Folder | What |
|---|---|
| `voice` | `kokoro-v1.0.onnx` and `voices-v1.0.bin`, from the [kokoro-onnx releases](https://github.com/thewh1teagle/kokoro-onnx/releases) (the Kokoro voice is Apache-2.0) |
| `ffmpeg` | `ffmpeg` and `ffprobe`, version 7 or newer, from [ffmpeg.org](https://ffmpeg.org/download.html) |
| `venv` | a Python 3.11+ environment with `pip install numpy soundfile soxr kokoro-onnx` |

It also needs Google Chrome and Node 22 or newer.
