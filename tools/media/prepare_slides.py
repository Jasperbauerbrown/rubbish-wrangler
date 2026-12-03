#!/usr/bin/env python3
"""Turn raw phone photos/videos into web-ready slideshow media.

Usage: python tools/media/prepare_slides.py [inputs...] [--out assets/slides]
                                            [--force] [--max-seconds N]

No inputs -> everything in _incoming/slides/. Relative paths resolve against
the repo root (taken from this script's location), not the cwd.
Inputs are untrusted: ffmpeg is invoked with argument lists only.
"""
import argparse
import glob
import io
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageOps

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
    HEIF_OK = True
except Exception:  # missing or broken
    HEIF_OK = False

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_IN = REPO_ROOT / "_incoming" / "slides"
DEFAULT_OUT = REPO_ROOT / "assets" / "slides"

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}
VIDEO_EXTS = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"}
MAX_EDGE = 1920
JPEG_QUALITY = 82
MAX_FPS = 30
WARN_BYTES = 50 * 1024 * 1024
HDR_TRANSFERS = {"arib-std-b67", "smpte2084"}

INSTALL_HELP = (
    "ffmpeg/ffprobe not found. Install with:\n"
    "  winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements\n"
    "then re-run (WinGet install locations are searched automatically)."
)


class PrepError(Exception):
    pass


def slugify(stem):
    s = re.sub(r"[^a-z0-9.-]+", "-", stem.lower())
    s = re.sub(r"-{2,}", "-", s).strip("-.")
    if not s:
        raise PrepError(f"cannot make a slug from {stem!r}")
    if ".poster." in s + "." or s.endswith(".poster"):
        raise PrepError(f"slug {s!r} would look like a poster frame; rename the input")
    return s


def find_tool(name):
    p = shutil.which(name)
    if p:
        return p
    exe = name + (".exe" if os.name == "nt" else "")
    local = os.environ.get("LOCALAPPDATA")
    if local:
        base = Path(local) / "Microsoft" / "WinGet"
        cand = base / "Links" / exe
        if cand.is_file():
            return str(cand)
        hits = sorted(glob.glob(str(base / "Packages" / "Gyan.FFmpeg*" / "**" / "bin" / exe),
                                recursive=True))
        if hits:
            return hits[-1]
    return None


def human(n):
    if n < 1024:
        return f"{n} B"
    for unit in ("KB", "MB", "GB"):
        n /= 1024
        if n < 1024 or unit == "GB":
            return f"{n:.1f} {unit}"


def up_to_date(inp, outs):
    try:
        t = inp.stat().st_mtime
        return all(o.is_file() and o.stat().st_mtime >= t for o in outs)
    except OSError:
        return False


# ---------------------------------------------------------------- images
def process_image(src, dst):
    """Returns (width, height)."""
    with Image.open(src) as im:
        im.load()
        icc = im.info.get("icc_profile")
        im = ImageOps.exif_transpose(im)
        has_alpha = im.mode in ("RGBA", "LA", "PA", "La", "RGBa") or \
            (im.mode == "P" and "transparency" in im.info)
        if has_alpha:
            rgba = im.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.getchannel("A"))
            im = bg
        else:
            im = im.convert("RGB")
        if icc:  # e.g. iPhone Display P3 -> sRGB so colours survive profile stripping
            try:
                from PIL import ImageCms
                src_p = ImageCms.ImageCmsProfile(io.BytesIO(icc))
                im = ImageCms.profileToProfile(im, src_p, ImageCms.createProfile("sRGB"),
                                               outputMode="RGB")
            except Exception:
                pass
        im.thumbnail((MAX_EDGE, MAX_EDGE), Image.LANCZOS)  # never upscales
        # fresh save with no exif/icc arguments => no metadata written
        tmp = dst.with_name("." + dst.name + ".tmp")
        try:
            im.save(tmp, "JPEG", quality=JPEG_QUALITY, progressive=True, optimize=True)
            os.replace(tmp, dst)
        finally:
            if tmp.exists():
                tmp.unlink()
        return im.size


# ---------------------------------------------------------------- video
class Ffmpeg:
    def __init__(self, ffmpeg, ffprobe):
        self.ffmpeg, self.ffprobe = ffmpeg, ffprobe
        out = self._run([ffmpeg, "-hide_banner", "-filters"], check=False).stdout
        self.has_zscale = bool(re.search(r"\bzscale\b", out))

    @staticmethod
    def _run(cmd, check=True):
        r = subprocess.run(cmd, capture_output=True, text=True, errors="replace",
                           stdin=subprocess.DEVNULL)
        if check and r.returncode != 0:
            raise PrepError("%s failed:\n%s" % (Path(cmd[0]).name, r.stderr.strip()[-1500:]))
        return r

    def probe(self, path):
        r = self._run([self.ffprobe, "-v", "error", "-print_format", "json",
                       "-show_streams", "-show_format", str(path)])
        data = json.loads(r.stdout or "{}")
        vs = [s for s in data.get("streams", []) if s.get("codec_type") == "video"
              and s.get("disposition", {}).get("attached_pic", 0) != 1]
        if not vs:
            raise PrepError("no video stream found")
        v = vs[0]
        dur = None
        for val in (data.get("format", {}).get("duration"), v.get("duration")):
            try:
                dur = float(val)
                break
            except (TypeError, ValueError):
                pass
        return v, dur

    @staticmethod
    def fps_of(v):
        for key in ("avg_frame_rate", "r_frame_rate"):
            try:
                a, b = v.get(key, "0/0").split("/")
                if float(b):
                    return float(a) / float(b)
            except (ValueError, AttributeError):
                pass
        return None

    def vf_chain(self, hdr, fps_cap, pix):
        parts = []
        if hdr and self.has_zscale:
            parts.append("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
                         "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv")
        if fps_cap:
            parts.append(f"fps={MAX_FPS}")
        parts.append("scale=w='trunc(iw*min(1,%d/max(iw,ih))/2)*2':"
                     "h='trunc(ih*min(1,%d/max(iw,ih))/2)*2'" % (MAX_EDGE, MAX_EDGE))
        parts.append(f"format={pix}")
        return ",".join(parts)

    def encode(self, src, dst, poster, max_seconds, warn):
        v, dur = self.probe(src)
        hdr = v.get("color_transfer") in HDR_TRANSFERS
        if hdr and not self.has_zscale:
            warn("HDR source but this ffmpeg lacks zscale; output may look washed out")
        fps = self.fps_of(v)
        fps_cap = fps is not None and fps > MAX_FPS + 0.5
        tone = hdr and self.has_zscale
        tmp = dst.with_name("." + dst.stem + ".tmp.mp4")
        ptmp = poster.with_name("." + poster.stem + ".tmp.jpg")
        cmd = [self.ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(src),
               "-map", "0:v:0", "-an", "-map_metadata", "-1", "-map_chapters", "-1",
               "-vf", self.vf_chain(hdr, fps_cap, "yuv420p"),
               "-c:v", "libx264", "-preset", "slow", "-crf", "26",
               "-pix_fmt", "yuv420p", "-movflags", "+faststart",
               "-fflags", "+bitexact", "-flags:v", "+bitexact"]
        if tone:
            cmd += ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"]
        if max_seconds:
            cmd += ["-t", str(max_seconds)]
        cmd.append(str(tmp))
        try:
            self._run(cmd)
            eff = dur
            if max_seconds:
                eff = min(dur, max_seconds) if dur else max_seconds
            times = [1.0, 0.0] if (eff is None or eff > 1.0) else [0.0]
            ok = False
            for t in times:
                pcmd = [self.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                        "-ss", str(t), "-i", str(src), "-map", "0:v:0", "-an",
                        "-frames:v", "1", "-map_metadata", "-1",
                        "-vf", self.vf_chain(hdr, False, "yuvj420p"),
                        "-q:v", "3", "-f", "image2", str(ptmp)]
                r = self._run(pcmd, check=False)
                if r.returncode == 0 and ptmp.is_file() and ptmp.stat().st_size > 0:
                    ok = True
                    break
            if not ok:
                raise PrepError("could not extract poster frame")
            os.replace(tmp, dst)
            os.replace(ptmp, poster)
        finally:
            for t in (tmp, ptmp):
                if t.exists():
                    t.unlink()
        ov, odur = self.probe(dst)
        size = dst.stat().st_size
        if size > WARN_BYTES:
            warn(f"{dst.name} is {human(size)} (> 50 MB). GitHub rejects files over 100 MB and "
                 f"big files slow the page; use --max-seconds N or a shorter clip.")
        return int(ov["width"]), int(ov["height"]), odur


# ---------------------------------------------------------------- driver
def collect(inputs):
    files = []
    for p in inputs:
        p = Path(p)
        if p.is_dir():
            files += sorted(f for f in p.rglob("*") if f.is_file() and not f.is_symlink())
        elif p.is_file():
            files.append(p)
        else:
            raise PrepError(f"input not found: {p}")
    return files


def run(inputs, out_dir, force=False, max_seconds=None, warn=None):
    """Returns (rows, failures). Raises PrepError on slug collision / missing ffmpeg."""
    warn = warn or (lambda m: print("WARNING: " + m, file=sys.stderr))
    out_dir = Path(out_dir)
    if not inputs:
        DEFAULT_IN.mkdir(parents=True, exist_ok=True)
        inputs = [DEFAULT_IN]
    jobs, seen = [], {}
    for f in collect(inputs):
        ext = f.suffix.lower()
        if ext in IMAGE_EXTS:
            kind = "image"
        elif ext in VIDEO_EXTS:
            kind = "video"
        else:
            if f.name.lower() != "readme.txt" and not f.name.startswith("."):
                warn(f"skipping unsupported file: {f.name}")
            continue
        slug = slugify(f.stem)
        if slug in seen:
            raise PrepError(f"slug collision: '{seen[slug]}' and '{f}' both map to '{slug}'. "
                            f"Rename one; nothing was processed.")
        seen[slug] = f
        jobs.append((f, kind, slug))
    if not jobs:
        print("No media to process.")
        return [], 0
    out_dir.mkdir(parents=True, exist_ok=True)
    ff = None
    rows, failures = [], 0
    for f, kind, slug in jobs:
        try:
            if kind == "image":
                if f.suffix.lower() in (".heic", ".heif") and not HEIF_OK:
                    warn(f"skipping {f.name}: pillow-heif not available "
                         f"(python -m pip install --user pillow-heif)")
                    continue
                dst = out_dir / f"{slug}.jpg"
                if not force and up_to_date(f, [dst]):
                    rows.append((f.name, dst.name, f.stat().st_size, dst.stat().st_size,
                                 "skipped", ""))
                    continue
                w, h = process_image(f, dst)
                rows.append((f.name, dst.name, f.stat().st_size, dst.stat().st_size,
                             f"{w}x{h}", ""))
            else:
                dst = out_dir / f"{slug}.mp4"
                poster = out_dir / f"{slug}.poster.jpg"
                names = f"{dst.name}, {poster.name}"
                if not force and up_to_date(f, [dst, poster]):
                    rows.append((f.name, names, f.stat().st_size,
                                 dst.stat().st_size + poster.stat().st_size, "skipped", ""))
                    continue
                if ff is None:
                    exe, probe = find_tool("ffmpeg"), find_tool("ffprobe")
                    if not exe or not probe:
                        raise FileNotFoundError(INSTALL_HELP)
                    ff = Ffmpeg(exe, probe)
                w, h, dur = ff.encode(f, dst, poster, max_seconds, warn)
                rows.append((f.name, names, f.stat().st_size,
                             dst.stat().st_size + poster.stat().st_size, f"{w}x{h}",
                             f"{dur:.1f}s" if dur else "?"))
        except FileNotFoundError as e:
            raise PrepError(str(e))
        except Exception as e:  # corrupt file, ffmpeg failure, ...
            failures += 1
            warn(f"{f.name}: {e if isinstance(e, PrepError) else type(e).__name__ + ': ' + str(e)}")
    return rows, failures


def print_table(rows):
    head = ("input", "output", "in size", "out size", "dimensions", "duration")
    table = [head] + [(a, b, human(c), human(d), e, g) for a, b, c, d, e, g in rows]
    widths = [max(len(str(r[i])) for r in table) for i in range(len(head))]
    for i, r in enumerate(table):
        print("  ".join(str(c).ljust(w) for c, w in zip(r, widths)).rstrip())
        if i == 0:
            print("  ".join("-" * w for w in widths))


def main(argv=None):
    ap = argparse.ArgumentParser(description="Prepare web-ready slideshow media.")
    ap.add_argument("inputs", nargs="*", help="files or folders (default: _incoming/slides/)")
    ap.add_argument("--out", default="assets/slides", help="output folder (default: assets/slides)")
    ap.add_argument("--force", action="store_true", help="re-process even if up to date")
    ap.add_argument("--max-seconds", type=float, default=None, metavar="N",
                    help="trim videos to the first N seconds")
    a = ap.parse_args(argv)

    def rel(p):  # relative paths are repo-root relative, per spec
        p = Path(p)
        return p if p.is_absolute() else REPO_ROOT / p

    try:
        rows, failures = run([rel(p) for p in a.inputs], rel(a.out), a.force, a.max_seconds)
    except PrepError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 2
    if rows:
        print_table(rows)
    if failures:
        print(f"{failures} file(s) failed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
