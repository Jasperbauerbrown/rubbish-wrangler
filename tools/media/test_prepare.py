"""Tests for prepare_slides.py. Run: python -m unittest discover tools/media"""
import json
import os
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prepare_slides as ps  # noqa: E402
from PIL import Image  # noqa: E402

FFMPEG = ps.find_tool("ffmpeg")
FFPROBE = ps.find_tool("ffprobe")
HAVE_FF = bool(FFMPEG and FFPROBE)


def quiet_run(inputs, out, **kw):
    warns = []
    rows, failures = ps.run(inputs, out, warn=warns.append, **kw)
    return rows, failures, warns


def make_jpeg(path, size=(2400, 1600), orientation=6, gps=True):
    im = Image.effect_noise(size, 40).convert("RGB")
    exif = Image.Exif()
    exif[0x0112] = orientation
    exif[0x010F] = "TestPhone"
    if gps:
        gi = exif.get_ifd(0x8825)
        gi[1] = "N"
        gi[2] = (37.0, 46.0, 29.7)
        gi[3] = "W"
        gi[4] = (122.0, 25.0, 9.8)
        exif[0x8825] = gi
    im.save(path, "JPEG", exif=exif)


def ff(*args):
    r = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", *args],
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def probe(path):
    r = subprocess.run([FFPROBE, "-v", "error", "-print_format", "json", "-show_streams",
                        "-show_format", str(path)], capture_output=True, text=True)
    return json.loads(r.stdout)


def top_level_boxes(path):
    boxes, pos, size = [], 0, os.path.getsize(path)
    with open(path, "rb") as f:
        while pos < size:
            f.seek(pos)
            hdr = f.read(8)
            if len(hdr) < 8:
                break
            n, typ = struct.unpack(">I4s", hdr)
            if n == 1:
                n = struct.unpack(">Q", f.read(8))[0]
            boxes.append(typ.decode("latin1"))
            if n == 0:
                break
            pos += n
    return boxes


class SlugTests(unittest.TestCase):
    def test_rules(self):
        self.assertEqual(ps.slugify("01 My_Photo (final)"), "01-my-photo-final")
        self.assertEqual(ps.slugify("  IMG__1234  "), "img-1234")
        self.assertEqual(ps.slugify("v1.2-Test"), "v1.2-test")
        self.assertEqual(ps.slugify("a - _ b"), "a-b")

    def test_rejects_empty_and_poster(self):
        with self.assertRaises(ps.PrepError):
            ps.slugify("!!!")
        with self.assertRaises(ps.PrepError):
            ps.slugify("clip.poster")


class ImageTests(unittest.TestCase):
    def setUp(self):
        self._td = tempfile.TemporaryDirectory()
        self.tmp = Path(self._td.name)
        self.inp, self.out = self.tmp / "in", self.tmp / "out"
        self.inp.mkdir()

    def tearDown(self):
        self._td.cleanup()

    def test_jpeg_rotated_capped_stripped(self):
        src = self.inp / "02 Big Photo.JPG"
        make_jpeg(src)
        # sanity: the synthetic input really has GPS
        with Image.open(src) as im0:
            self.assertTrue(im0.getexif().get_ifd(0x8825))
        rows, failures, warns = quiet_run([self.inp], self.out)
        self.assertEqual(failures, 0)
        dst = self.out / "02-big-photo.jpg"
        self.assertTrue(dst.is_file())
        with Image.open(dst) as im:
            self.assertEqual(im.size, (1280, 1920))  # orientation 6 applied, long edge 1920
            self.assertEqual(len(im.getexif()), 0)
            self.assertFalse(im.getexif().get_ifd(0x8825))
            self.assertNotIn("exif", im.info)
            self.assertNotIn("icc_profile", im.info)
            self.assertTrue(im.info.get("progressive") or im.info.get("progression"))
        raw = dst.read_bytes()
        self.assertNotIn(b"Exif", raw)
        self.assertNotIn(b"TestPhone", raw)

    def test_no_upscale(self):
        src = self.inp / "small.jpg"
        make_jpeg(src, size=(400, 300), orientation=1)
        quiet_run([self.inp], self.out)
        with Image.open(self.out / "small.jpg") as im:
            self.assertEqual(im.size, (400, 300))

    def test_png_alpha_flattened_on_white(self):
        Image.new("RGBA", (50, 50), (255, 0, 0, 0)).save(self.inp / "t.PNG")
        quiet_run([self.inp], self.out)
        with Image.open(self.out / "t.jpg") as im:
            self.assertEqual(im.mode, "RGB")
            px = im.getpixel((25, 25))
            self.assertTrue(all(c >= 250 for c in px), px)

    def test_heic(self):
        if not ps.HEIF_OK:
            self.skipTest("pillow-heif unavailable")
        import pillow_heif
        src = self.inp / "phone.HEIC"
        try:
            pillow_heif.from_pillow(Image.effect_noise((600, 400), 30).convert("RGB")).save(
                src, exif=_exif_bytes())
        except Exception as e:
            self.skipTest(f"cannot write HEIC: {e}")
        rows, failures, _ = quiet_run([self.inp], self.out)
        self.assertEqual(failures, 0)
        with Image.open(self.out / "phone.jpg") as im:
            self.assertEqual(len(im.getexif()), 0)
            self.assertFalse(im.getexif().get_ifd(0x8825))

    def test_collision_fails_without_output(self):
        make_jpeg(self.inp / "My Photo.jpg")
        Image.new("RGB", (10, 10)).save(self.inp / "my_photo.png")
        with self.assertRaises(ps.PrepError) as cm:
            quiet_run([self.inp], self.out)
        self.assertIn("collision", str(cm.exception))
        self.assertFalse(self.out.exists() and any(self.out.iterdir()))

    def test_idempotent_and_force(self):
        src = self.inp / "a.jpg"
        make_jpeg(src, size=(200, 100), orientation=1)
        rows, _, _ = quiet_run([src], self.out)
        self.assertNotEqual(rows[0][4], "skipped")
        dst = self.out / "a.jpg"
        m1 = dst.stat().st_mtime_ns
        time.sleep(0.05)
        rows, _, _ = quiet_run([src], self.out)
        self.assertEqual(rows[0][4], "skipped")
        self.assertEqual(dst.stat().st_mtime_ns, m1)
        rows, _, _ = quiet_run([src], self.out, force=True)
        self.assertNotEqual(rows[0][4], "skipped")
        # touching the input makes it stale again
        future = time.time() + 100
        os.utime(src, (future, future))
        rows, _, _ = quiet_run([src], self.out)
        self.assertNotEqual(rows[0][4], "skipped")

    def test_corrupt_image_reports_failure(self):
        (self.inp / "bad.jpg").write_bytes(b"not an image")
        rows, failures, warns = quiet_run([self.inp], self.out)
        self.assertEqual(failures, 1)

    def test_cli_from_other_cwd(self):
        # Explicit absolute paths + --out; cwd is unrelated.
        src = self.inp / "c.jpg"
        make_jpeg(src, size=(100, 100), orientation=1)
        r = subprocess.run([sys.executable, str(Path(ps.__file__)), str(src), "--out",
                            str(self.out)], cwd=str(self.tmp), capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("c.jpg", r.stdout)
        self.assertTrue((self.out / "c.jpg").is_file())


def _exif_bytes():
    e = Image.Exif()
    e[0x010F] = "TestPhone"
    gi = e.get_ifd(0x8825)
    gi[1] = "N"
    gi[2] = (37.0, 46.0, 29.7)
    e[0x8825] = gi
    return e.tobytes()


@unittest.skipUnless(HAVE_FF, "ffmpeg not found")
class VideoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._td = tempfile.TemporaryDirectory()
        t = cls.tmp = Path(cls._td.name)
        cls.src = t / "src"
        cls.src.mkdir()
        s = cls.src
        # landscape with audio and metadata (location tag), 2 s
        ff("-f", "lavfi", "-i", "testsrc=size=320x180:rate=10:duration=2",
           "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
           "-metadata", "location=+37.7749-122.4194/", "-metadata", "title=secret",
           str(s / "03 Clip With Audio.MOV"))
        # rotation metadata: coded 160x96, display rotated 90 => portrait
        ff("-f", "lavfi", "-i", "testsrc=size=160x96:rate=10:duration=1",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", str(t / "plain.mp4"))
        ff("-display_rotation", "90", "-i", str(t / "plain.mp4"), "-c", "copy",
           str(s / "rotated.mp4"))
        # oversize + 60 fps
        ff("-f", "lavfi", "-i", "testsrc=size=2560x1440:rate=60:duration=0.5",
           "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
           str(s / "huge.mp4"))
        # very short clip (poster must come from t=0)
        ff("-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=0.5",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", str(s / "short.mp4"))
        # HDR-tagged (HLG) clip
        ff("-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=1",
           "-c:v", "libx264", "-pix_fmt", "yuv420p",
           "-vf", "setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc",
           "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc",
           str(s / "hdr.mov"))
        assert probe(s / "hdr.mov")["streams"][0].get("color_transfer") == "arib-std-b67"
        cls.out = t / "out"
        cls.rows, cls.failures, cls.warns = quiet_run([s], cls.out, max_seconds=None)

    @classmethod
    def tearDownClass(cls):
        cls._td.cleanup()

    def test_all_ok(self):
        self.assertEqual(self.failures, 0, self.warns)

    def v(self, name):
        return probe(self.out / name)

    def vstream(self, name):
        return [s for s in self.v(name)["streams"] if s["codec_type"] == "video"][0]

    def test_audio_stripped_h264_yuv420p(self):
        info = self.v("03-clip-with-audio.mp4")
        self.assertEqual([s["codec_type"] for s in info["streams"]], ["video"])
        v = info["streams"][0]
        self.assertEqual(v["codec_name"], "h264")
        self.assertEqual(v["pix_fmt"], "yuv420p")
        self.assertEqual((v["width"], v["height"]), (320, 180))

    def test_metadata_stripped(self):
        info = self.v("03-clip-with-audio.mp4")
        tags = {k.lower(): str(val) for k, val in info["format"].get("tags", {}).items()}
        for k, val in tags.items():
            self.assertNotIn(k, ("location", "title", "com.apple.quicktime.location.iso6709"))
            self.assertNotIn("37.77", val)
        raw = (self.out / "03-clip-with-audio.mp4").read_bytes()
        self.assertNotIn(b"37.7749", raw)
        self.assertNotIn(b"secret", raw)

    def test_faststart(self):
        for name in ("03-clip-with-audio.mp4", "huge.mp4", "rotated.mp4"):
            boxes = top_level_boxes(self.out / name)
            self.assertIn("moov", boxes)
            self.assertLess(boxes.index("moov"), boxes.index("mdat"), name)

    def test_posters_exist_and_clean(self):
        for name in ("03-clip-with-audio", "rotated", "huge", "short", "hdr"):
            p = self.out / f"{name}.poster.jpg"
            self.assertTrue(p.is_file(), name)
            with Image.open(p) as im:
                self.assertEqual(im.format, "JPEG")
                self.assertEqual(len(im.getexif()), 0)
                self.assertLessEqual(max(im.size), 1920)

    def test_poster_matches_video_dims(self):
        for name in ("03-clip-with-audio", "rotated", "huge"):
            v = self.vstream(f"{name}.mp4")
            with Image.open(self.out / f"{name}.poster.jpg") as im:
                self.assertEqual(im.size, (v["width"], v["height"]), name)

    def test_short_clip_poster(self):
        # a 0.5 s clip must still get a poster (taken at t=0)
        self.assertTrue((self.out / "short.poster.jpg").stat().st_size > 0)

    def test_rotation_gives_portrait(self):
        v = self.vstream("rotated.mp4")
        self.assertEqual((v["width"], v["height"]), (96, 160))
        with Image.open(self.out / "rotated.poster.jpg") as im:
            self.assertEqual(im.size, (96, 160))

    def test_size_cap_even_dims_fps_cap(self):
        v = self.vstream("huge.mp4")
        self.assertEqual(max(v["width"], v["height"]), 1920)
        self.assertEqual(v["width"] % 2, 0)
        self.assertEqual(v["height"] % 2, 0)
        a, b = v["avg_frame_rate"].split("/")
        self.assertLessEqual(float(a) / float(b), 30.01)

    def test_hdr_handled(self):
        v = self.vstream("hdr.mp4")
        self.assertEqual(v["pix_fmt"], "yuv420p")
        if ps.Ffmpeg(FFMPEG, FFPROBE).has_zscale:
            self.assertEqual(v.get("color_transfer"), "bt709")
        else:
            self.assertTrue(any("zscale" in w for w in self.warns))

    def test_idempotent_video(self):
        name = "short.mp4"
        mt = (self.out / "short.mp4").stat().st_mtime_ns
        rows, failures, _ = quiet_run([self.src / name], self.out)
        self.assertEqual(rows[0][4], "skipped")
        self.assertEqual((self.out / "short.mp4").stat().st_mtime_ns, mt)

    def test_max_seconds_trim(self):
        out = self.tmp / "out_trim"
        rows, failures, _ = quiet_run([self.src / "03 Clip With Audio.MOV"], out, max_seconds=1)
        self.assertEqual(failures, 0)
        dur = float(probe(out / "03-clip-with-audio.mp4")["format"]["duration"])
        self.assertLess(dur, 1.3)
        self.assertTrue((out / "03-clip-with-audio.poster.jpg").is_file())

    def test_no_leftover_temp_files(self):
        left = [p.name for p in self.out.iterdir() if p.name.startswith(".")]
        self.assertEqual(left, [])


if __name__ == "__main__":
    unittest.main()
