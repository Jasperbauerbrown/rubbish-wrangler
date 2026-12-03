Slideshow drop folder (git-ignored)
===================================
1. Copy raw phone photos and videos in here.
   Photos: .jpg .jpeg .png .webp .heic .heif
   Videos: .mp4 .mov .m4v .mkv .webm .avi
2. Name files with a numeric prefix to set the slide order, e.g.
   01-intro.heic, 02-demo.mov, 03-team.jpg
3. From the repo root run:
       python tools/media/prepare_slides.py
   Web-ready files (metadata and GPS stripped) land in assets/slides/.
   Use --force to redo files, --max-seconds N to trim videos.
4. Commit assets/slides/. Do not commit the originals.
