#!/usr/bin/env python3
"""깃허브 화면 띄우기 — 깃허브 저장소의 media 폴더에 올린 사진·영상을 화면에 계속 돌려 보여준다.

동작 방식
  1. 이 폴더(깃허브 저장소를 내려받은 폴더)에서 실행한다.
  2. 정해진 간격마다 `git pull`로 새로 올린 사진·영상을 받아온다.
  3. 내 컴퓨터 안에서만 열리는 작은 웹서버(http://127.0.0.1:8765)를 띄우고
     브라우저를 전체화면으로 열어 슬라이드쇼를 보여준다.

외부 패키지 없이 파이썬 3.8 이상만 있으면 된다.
"""
import hashlib
import json
import mimetypes
import os
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
MEDIA_DIR = ROOT / "media"
SETTINGS_FILE = ROOT / "settings.json"

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".avif"}
VIDEO_EXT = {".mp4", ".webm", ".mov", ".m4v", ".ogg"}

DEFAULT_SETTINGS = {
    "photo_seconds": 8,        # 사진 한 장을 보여줄 시간(초)
    "sync_minutes": 1,         # 깃허브에서 새 파일을 확인하는 간격(분)
    "shuffle": False,          # true면 순서를 섞어서 보여줌
    "video_sound": False,      # true면 영상 소리 켬(브라우저에 따라 막힐 수 있음)
    "fit": "contain",          # contain: 잘리지 않게 / cover: 화면 꽉 채움(가장자리 잘림)
    "port": 8765,
    "fullscreen": False,       # false면 옮기고 크기 바꿀 수 있는 창으로 띄움
    "mode": "overlay",         # overlay: 맥 화면 위에 테두리 없이 띄움(맥 전용) / window: 브라우저 창
}
WINDOW_FILE = ROOT / ".window.json"   # 창 위치·크기 기억(이 컴퓨터에만 저장)


def log(msg):
    print(time.strftime("[%H:%M:%S] ") + msg, flush=True)


def load_settings():
    settings = dict(DEFAULT_SETTINGS)
    if SETTINGS_FILE.exists():
        try:
            settings.update(json.loads(SETTINGS_FILE.read_text(encoding="utf-8")))
        except Exception as e:  # 설정 파일이 깨져도 기본값으로 계속 돈다
            log(f"settings.json을 읽지 못해 기본값을 씁니다: {e}")
    return settings


def list_media():
    items = []
    if MEDIA_DIR.exists():
        for p in sorted(MEDIA_DIR.rglob("*"), key=lambda x: str(x).lower()):
            if not p.is_file() or p.name.startswith("."):
                continue
            ext = p.suffix.lower()
            if ext in IMAGE_EXT:
                kind = "image"
            elif ext in VIDEO_EXT:
                kind = "video"
            else:
                continue
            rel = p.relative_to(ROOT).as_posix()
            st = p.stat()
            items.append({"src": "/" + rel, "type": kind, "v": int(st.st_mtime)})
    return items


def git_pull():
    if not (ROOT / ".git").exists():
        return
    try:
        r = subprocess.run(
            ["git", "-C", str(ROOT), "pull", "--ff-only", "--quiet"],
            capture_output=True, text=True, timeout=300,
        )
        if r.returncode != 0:
            log("git pull 실패(인터넷·로그인 확인): " + (r.stderr.strip() or r.stdout.strip()))
    except Exception as e:
        log(f"git pull 오류: {e}")


def sync_loop():
    while True:
        git_pull()
        minutes = max(0.25, float(load_settings().get("sync_minutes", 1)))
        time.sleep(minutes * 60)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass  # 접속 로그는 숨김

    def send_json(self, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        if path in ("/", "/index.html"):
            self.path = "/player.html"
            return super().do_GET()
        if path == "/api/playlist":
            items = list_media()
            settings = load_settings()
            sig = hashlib.md5(json.dumps([items, settings], sort_keys=True).encode()).hexdigest()
            return self.send_json({"items": items, "settings": settings, "version": sig})
        # 사진·영상과 화면 파일만 내보낸다(저장소의 다른 파일은 막음)
        if path.startswith("/media/") or path == "/player.html":
            return super().do_GET()
        self.send_error(404)

    def do_POST(self):
        if urlparse(self.path).path == "/api/quit":
            self.send_json({"ok": True})
            if overlay_proc and overlay_proc.poll() is None:
                overlay_proc.terminate()
            log("끄기 요청을 받아 종료합니다.")
            threading.Timer(0.3, lambda: os._exit(0)).start()
            return
        if urlparse(self.path).path == "/api/window":
            try:
                n = int(self.headers.get("Content-Length", 0))
                data = json.loads(self.rfile.read(n) or b"{}")
                win = {k: int(data[k]) for k in ("x", "y", "width", "height")}
                if win["width"] >= 200 and win["height"] >= 150:
                    WINDOW_FILE.write_text(json.dumps(win), encoding="utf-8")
            except Exception:
                pass
            return self.send_json({"ok": True})
        self.send_error(404)


def find_chrome():
    candidates = []
    if sys.platform == "darwin":
        candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
    elif sys.platform.startswith("win"):
        for base in (os.environ.get("PROGRAMFILES", ""), os.environ.get("PROGRAMFILES(X86)", ""),
                     os.environ.get("LOCALAPPDATA", "")):
            candidates += [
                os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"),
                os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
            ]
    else:
        for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge"):
            found = shutil.which(name)
            if found:
                candidates.append(found)
    for c in candidates:
        if c and os.path.exists(c):
            return c
    return None


OVERLAY_JS = ROOT / "overlay" / "overlay.js"
overlay_proc = None


def open_overlay(port):
    """맥 화면 위에 테두리 없이 띄운다(맥 기본 osascript 사용, 따로 설치할 것 없음)."""
    global overlay_proc
    if sys.platform != "darwin" or not OVERLAY_JS.exists():
        return False
    try:
        for f in (".request", ".state"):   # 지난번 신호 파일 정리
            (ROOT / "overlay" / f).unlink(missing_ok=True)
        overlay_proc = subprocess.Popen(["osascript", "-l", "JavaScript", str(OVERLAY_JS), str(port),
                                         str(ROOT / "overlay")],
                                        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        time.sleep(1.5)
        if overlay_proc.poll() is not None:
            log("화면 위 띄우기 실패, 창으로 엽니다: " + (overlay_proc.stderr.read() or "").strip()[-300:])
            return False
        log("맥 화면 위에 띄웠습니다. 끌어서 옮기고, 휠·핀치로 크기 조절, 오른쪽 클릭 → 끄기.")
        threading.Thread(target=watch_overlay, daemon=True).start()
        return True
    except Exception as e:
        log(f"화면 위 띄우기 실패, 창으로 엽니다: {e}")
        return False


def watch_overlay():
    """띄운 화면을 '끄기'로 닫으면 프로그램 전체도 끝낸다."""
    overlay_proc.wait()
    log("화면을 닫아서 프로그램을 끝냅니다.")
    os._exit(0)


def open_screen(url):
    if "--no-browser" in sys.argv:
        return
    settings = load_settings()
    if settings.get("mode", "overlay") == "overlay" and open_overlay(settings.get("port", 8765)):
        return
    chrome = find_chrome()
    if chrome:
        profile = ROOT / ".browser-profile"  # 평소 쓰는 브라우저와 분리된 전용 창
        args = [chrome, f"--app={url}", "--autoplay-policy=no-user-gesture-required",
                "--no-first-run", "--disable-session-crashed-bubble", f"--user-data-dir={profile}"]
        if load_settings().get("fullscreen"):
            args += ["--kiosk", "--start-fullscreen"]
        else:
            win = {"x": 100, "y": 100, "width": 960, "height": 540}
            try:
                win.update(json.loads(WINDOW_FILE.read_text(encoding="utf-8")))
            except Exception:
                pass
            args += [f"--window-position={win['x']},{win['y']}",
                     f"--window-size={win['width']},{win['height']}"]
        subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        log("화면 창을 열었습니다. 창을 원하는 곳에 끌어다 두면 다음에도 그 자리에 뜹니다. 끄기: 창 닫기(맥 ⌘Q, 윈도우 Alt+F4).")
    else:
        webbrowser.open(url)
        log("기본 브라우저로 열었습니다. 화면을 클릭한 뒤 F 키를 누르면 전체화면이 됩니다.")


def main():
    MEDIA_DIR.mkdir(exist_ok=True)
    settings = load_settings()
    port = int(settings.get("port", 8765))
    mimetypes.add_type("video/mp4", ".m4v")
    mimetypes.add_type("video/quicktime", ".mov")
    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("image/avif", ".avif")

    if (ROOT / ".git").exists():
        # 화면은 바로 띄우고, 깃허브 동기화는 뒤에서 진행(인터넷이 느려도 기다리지 않음)
        threading.Thread(target=sync_loop, daemon=True).start()
    else:
        log("이 폴더는 깃 저장소가 아니라서 자동 동기화 없이 media 폴더만 보여줍니다.")

    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError:
        # 이미 켜져 있음: 숨겨 둔 화면을 다시 보이게만 하고 끝냄
        (ROOT / "overlay" / ".request").write_text("show", encoding="utf-8")
        log("이미 켜져 있어서 화면을 다시 보이게 했습니다.")
        return
    url = f"http://127.0.0.1:{port}/"
    log(f"화면 주소: {url}  (사진·영상 {len(list_media())}개)")
    threading.Timer(0.8, open_screen, args=[url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("종료합니다.")


if __name__ == "__main__":
    main()
