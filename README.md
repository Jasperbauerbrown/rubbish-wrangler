# Rubbish Wrangler – project site

Static site for the Rubbish Wrangler senior design project (CSU Mechanical Engineering, 2026).
It is built with Jekyll and served by GitHub Pages. Every push to `main` redeploys the site.

## Where things live

| To change… | Edit |
|---|---|
| Page text | `index.md`, `problem.md`, `design.md`, `electrical.md`, `testing.md`, `business.md`, `team.md` (Markdown) |
| Numbers in the widgets (stats, specs, timeline, test results, costs) | `_data/project.yml` |
| Top navigation | `_data/nav.yml` |
| Images | `assets/img/` (keep them under ~1600 px wide) |
| Look and feel | `assets/css/site.css` |
| Page shell (header, footer) | `_layouts/default.html` |
| Reusable widgets | `_includes/` |

Small text edits can be made right in GitHub's web editor (pencil icon on any file).

## Adding an image to a page

Put the file in `assets/img/`, then add this to the page:

```liquid
{% include figure.html src="my-image.jpg" caption="What it shows." %}
```

Add `class="pad"` for CAD renders and diagrams with white backgrounds.
Add `dark="my-image-dark.png"` to swap in a dark-mode version (used for the Onshape light/dark renders).

## Local preview

```sh
bundle exec jekyll serve
# open http://localhost:4000/rubbish-wrangler/
```

## Incoming material

`_incoming/` is git-ignored. It is the drop folder for new renders, diagrams, BOMs and so on that are waiting to go into the site.

## 3D CAD viewer (Design page)

The model is `assets/cad/robot.glb`, made from the Onshape export:

1. Export the top-level assembly from Onshape as **GLTF** (one file). Suppress the fasteners first.
2. Optimize it with `node tools/cad/optimize.mjs <export.gltf> assets/cad/robot.glb`. The script uses `@gltf-transform/core`, `@gltf-transform/functions`, `@gltf-transform/extensions` and `meshoptimizer`. It simplifies and compresses the model and rotates it from Onshape's Z-up to Y-up.

Part labels and subsystem colors come from the Onshape part names. Tidy names or regroup parts in the `RENAME` and `SUBSYSTEM_RULES` lists at the top of `assets/js/cad-viewer.js`. three.js r160 is vendored in `assets/vendor/three/` (MIT).

## Simulator

`simulator/app/` is a standalone static app, also embeddable as an iframe. Its main files:

- `sim.js`: the robot model.
- `transport.js`: chooses where telemetry comes from. The default is the in-browser sim; `?ws=ws://host:8765/ws` connects to the `trashbot-control` FastAPI server (or the real robot bridge) using the same JSON contract.

Tests: `cd tools/sim-tests && node --test`.

## Slideshow media

Drop raw phone photos and videos into `_incoming/slides/` (git-ignored; see the README.txt there). Prefix names with `01-`, `02-`... to set slide order. Then, from anywhere:

```
python tools/media/prepare_slides.py [inputs...] [--out assets/slides] [--force] [--max-seconds N]
```

With no inputs it processes everything in `_incoming/slides/`. Output goes flat into `assets/slides/`: `<slug>.jpg` for images (max 1920 px, progressive, all EXIF/GPS stripped) and `<slug>.mp4` plus `<slug>.poster.jpg` for videos (H.264, 1080p max, 30 fps max, no audio, metadata stripped, faststart). Up-to-date outputs are skipped unless `--force`. Two inputs with the same slug is an error. Commit the outputs, not the originals.

Dependencies: Python 3 with `Pillow` and `pillow-heif` (`python -m pip install --user Pillow pillow-heif`; needed for HEIC), and ffmpeg/ffprobe for video (`winget install --id Gyan.FFmpeg -e`; found on PATH or in the WinGet folders). Tests: `python -m unittest discover tools/media`.

Everything in `assets/slides/` appears automatically, in filename order, in the home page slideshow ("See it in action"; hidden while the folder is empty) and on the expo page. To add captions or change how long a photo shows, edit `_data/slides.yml`.

**Expo monitor:** open `/rubbish-wrangler/expo/`, then click once or press **F** for full screen (or use the browser's F11). The page loops forever and keeps the screen awake. Controls hide after a few seconds idle. Keys: ←/→ step, Space pauses. `?s=8` sets the seconds per photo (default 6). Videos always play to the end.
