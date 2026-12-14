"""Films of the Omniverse RTX view: the MedVerse extension renders them a frame at a time, and
ffmpeg (bundled by imageio-ffmpeg) makes the frames into an MP4 as they arrive."""

from pathlib import Path
import subprocess

import imageio_ffmpeg


class FilmEncoder:
    """An H.264 MP4 at `path`, from JPEG frames given in order."""

    def __init__(self, path: Path, fps: int):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self._partial = path.with_name(f"{path.stem}.partial{path.suffix}")
        self._log = path.with_suffix(".log")
        with self._log.open("wb") as log:
            self._process = subprocess.Popen(
                [
                    imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y",
                    "-f", "image2pipe", "-framerate", str(fps), "-c:v", "mjpeg", "-i", "pipe:0",
                    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart", str(self._partial),
                ],
                stdin=subprocess.PIPE,
                stderr=log,
            )

    def add(self, jpeg: bytes) -> bool:
        """False once the encoder has stopped (cancelled, or failed)."""
        try:
            self._process.stdin.write(jpeg)
            return True
        except (BrokenPipeError, ValueError):
            return False

    def finish(self) -> bool:
        """Waits for the last frames to be encoded; whether the film is at `path`."""
        try:
            self._process.stdin.close()
        except BrokenPipeError:
            pass
        if self._process.wait() != 0:
            return False
        try:
            self._partial.replace(self.path)
        except FileNotFoundError:  # removed meanwhile, as a newer film began
            return False
        return True

    def cancel(self) -> None:
        self._process.kill()
        self._process.wait()
        self._partial.unlink(missing_ok=True)

    @property
    def error(self) -> str:
        return self._log.read_text(errors="replace").strip()[-500:] if self._log.exists() else ""
