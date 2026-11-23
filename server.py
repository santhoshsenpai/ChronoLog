import hashlib
import json
import os
import sqlite3
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

DB_FILE = "chronolog.db"
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")

# Windows hosts path & default distracting sites for laptop Focus Lock
HOSTS_PATH = r"C:\Windows\System32\drivers\etc\hosts"
BLOCK_MARKER = "# CHRONOLOG_FOCUS_BLOCK"
BLOCKED_SITES = [
    "www.youtube.com", "youtube.com",
    "www.instagram.com", "instagram.com",
    "www.reddit.com", "reddit.com",
    "x.com", "www.x.com", "twitter.com"
]


def get_db():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS goals (
            user_id INTEGER PRIMARY KEY,
            daily_minutes INTEGER DEFAULT 180,
            weekly_minutes INTEGER DEFAULT 1080,
            monthly_minutes INTEGER DEFAULT 4320,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS focus_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            mode TEXT NOT NULL,
            task_label TEXT DEFAULT 'General Study',
            duration_minutes INTEGER NOT NULL,
            status TEXT NOT NULL,
            session_date TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    """)

    conn.commit()
    conn.close()


def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def toggle_site_blocker(enable: bool) -> dict:
    """Blocks/unblocks distracting sites on Windows when run as Administrator."""
    if os.name != "nt" or not os.path.exists(HOSTS_PATH):
        return {"blocked": False, "note": "Not running on Windows"}

    try:
        with open(HOSTS_PATH, "r", encoding="utf-8") as f:
            lines = [line for line in f.readlines() if BLOCK_MARKER not in line]

        if enable:
            for site in BLOCKED_SITES:
                lines.append(f"127.0.0.1 {site} {BLOCK_MARKER}\n")

        with open(HOSTS_PATH, "w", encoding="utf-8") as f:
            f.writelines(lines)

        return {"blocked": enable, "note": "Site blocker updated"}
    except PermissionError:
        # Gracefully ignored in non-admin college lab environments
        return {"blocked": False, "note": "Run as Administrator on laptop to enable OS site blocking"}


def calculate_streak(cur, user_id: int) -> int:
    cur.execute("""
        SELECT DISTINCT session_date
        FROM focus_sessions
        WHERE user_id = ? AND status = 'completed' AND duration_minutes > 0
        ORDER BY session_date DESC
    """, (user_id,))
    dates = [row["session_date"] for row in cur.fetchall()]
    if not dates:
        return 0

    today = date.today()
    yesterday = today - timedelta(days=1)
    latest = date.fromisoformat(dates[0])

    if latest < yesterday:
        return 0

    streak = 0
    expected = latest
    for d_str in dates:
        d = date.fromisoformat(d_str)
        if d == expected:
            streak += 1
            expected -= timedelta(days=1)
        elif d < expected:
            break
    return streak


class ChronoLogHandler(BaseHTTPRequestHandler):
    def send_json(self, status_code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", 0))
        if length == 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path.startswith("/api/dashboard/"):
            user_id = int(path.split("/")[-1])
            self.handle_dashboard(user_id)
            return

        # Serve static frontend files
        if path == "/":
            path = "/index.html"

        file_path = os.path.normpath(os.path.join(STATIC_DIR, path.lstrip("/")))
        if not file_path.startswith(STATIC_DIR) or not os.path.isfile(file_path):
            self.send_error(404, "File Not Found")
            return

        ext = os.path.splitext(file_path)[1].lower()
        mime_types = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".svg": "image/svg+xml",
            ".png": "image/png"
        }
        with open(file_path, "rb") as f:
            content = f.read()

        self.send_response(200)
        self.send_header("Content-Type", mime_types.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_POST(self):
        path = urlparse(self.path).path
        data = self.read_json()

        if path == "/api/register":
            self.handle_register(data)
        elif path == "/api/login":
            self.handle_login(data)
        elif path == "/api/sessions":
            self.handle_save_session(data)
        elif path == "/api/goals":
            self.handle_update_goals(data)
        elif path == "/api/blocker":
            result = toggle_site_blocker(bool(data.get("enable", False)))
            self.send_json(200, result)
        else:
            self.send_json(404, {"error": "Endpoint not found"})

    def handle_register(self, data: dict):
        username = data.get("username", "").strip()
        email = data.get("email", "").strip().lower()
        password = data.get("password", "")

        if not username or not email or not password:
            self.send_json(400, {"error": "Username, email, and password are required."})
            return

        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                "INSERT INTO users (username, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
                (username, email, hash_password(password), datetime.now().isoformat())
            )
            user_id = cur.lastrowid
            cur.execute("INSERT INTO goals (user_id) VALUES (?)", (user_id,))
            conn.commit()
            self.send_json(201, {"user_id": user_id, "username": username, "email": email})
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "Username or email already exists."})
        finally:
            conn.close()

    def handle_login(self, data: dict):
        username = data.get("username", "").strip()
        password = data.get("password", "")

        conn = get_db()
        cur = conn.cursor()
        cur.execute(
            "SELECT id, username, email FROM users WHERE (username = ? OR email = ?) AND password_hash = ?",
            (username, username.lower(), hash_password(password))
        )
        user = cur.fetchone()
        conn.close()

        if not user:
            self.send_json(401, {"error": "Invalid username/email or password."})
            return

        self.send_json(200, {
            "user_id": user["id"],
            "username": user["username"],
            "email": user["email"]
        })

    def handle_save_session(self, data: dict):
        user_id = data.get("user_id")
        mode = data.get("mode", "Pomodoro")
        task_label = data.get("task_label", "General Study").strip() or "General Study"
        duration_minutes = int(data.get("duration_minutes", 0))
        status = data.get("status", "completed")

        if not user_id or duration_minutes <= 0:
            self.send_json(400, {"error": "Valid user_id and duration_minutes required."})
            return

        today_str = date.today().isoformat()
        conn = get_db()
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO focus_sessions (user_id, mode, task_label, duration_minutes, status, session_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (user_id, mode, task_label, duration_minutes, status, today_str, datetime.now().isoformat()))
        conn.commit()
        conn.close()

        # Automatically release OS site blocker when session completes
        toggle_site_blocker(False)
        self.send_json(201, {"message": "Session saved successfully"})

    def handle_update_goals(self, data: dict):
        user_id = data.get("user_id")
        daily = int(data.get("daily_minutes", 180))
        weekly = int(data.get("weekly_minutes", 1080))
        monthly = int(data.get("monthly_minutes", 4320))

        conn = get_db()
        cur = conn.cursor()
        cur.execute("""
            UPDATE goals
            SET daily_minutes = ?, weekly_minutes = ?, monthly_minutes = ?
            WHERE user_id = ?
        """, (daily, weekly, monthly, user_id))
        conn.commit()
        conn.close()
        self.send_json(200, {"message": "Goals updated"})

    def handle_dashboard(self, user_id: int):
        today = date.today()
        week_start = today - timedelta(days=today.weekday())  # Monday
        month_start = today.replace(day=1)

        conn = get_db()
        cur = conn.cursor()

        cur.execute("SELECT * FROM goals WHERE user_id = ?", (user_id,))
        goals_row = cur.fetchone()
        goals = dict(goals_row) if goals_row else {"daily_minutes": 180, "weekly_minutes": 1080, "monthly_minutes": 4320}

        def sum_minutes(start_date: date) -> int:
            cur.execute("""
                SELECT COALESCE(SUM(duration_minutes), 0) AS total
                FROM focus_sessions
                WHERE user_id = ? AND status = 'completed' AND session_date >= ?
            """, (user_id, start_date.isoformat()))
            return cur.fetchone()["total"]

        today_mins = sum_minutes(today)
        week_mins = sum_minutes(week_start)
        month_mins = sum_minutes(month_start)
        streak = calculate_streak(cur, user_id)

        # Last 7 days bar chart data
        chart_days = []
        for i in range(6, -1, -1):
            d = today - timedelta(days=i)
            cur.execute("""
                SELECT COALESCE(SUM(duration_minutes), 0) AS total
                FROM focus_sessions
                WHERE user_id = ? AND status = 'completed' AND session_date = ?
            """, (user_id, d.isoformat()))
            chart_days.append({
                "date": d.strftime("%a"),
                "full_date": d.isoformat(),
                "minutes": cur.fetchone()["total"]
            })

        # Mode breakdown
        cur.execute("""
            SELECT mode, COALESCE(SUM(duration_minutes), 0) AS total
            FROM focus_sessions
            WHERE user_id = ? AND status = 'completed'
            GROUP BY mode
        """, (user_id,))
        mode_breakdown = {row["mode"]: row["total"] for row in cur.fetchall()}

        # Recent 15 sessions
        cur.execute("""
            SELECT id, mode, task_label, duration_minutes, status, session_date, created_at
            FROM focus_sessions
            WHERE user_id = ?
            ORDER BY id DESC LIMIT 15
        """, (user_id,))
        recent_sessions = [dict(row) for row in cur.fetchall()]

        conn.close()
        self.send_json(200, {
            "today_minutes": today_mins,
            "week_minutes": week_mins,
            "month_minutes": month_mins,
            "goals": goals,
            "streak": streak,
            "chart_days": chart_days,
            "mode_breakdown": mode_breakdown,
            "recent_sessions": recent_sessions
        })


if __name__ == "__main__":
    init_db()
    toggle_site_blocker(False)  # Ensure clean hosts state on boot
    port = 8000
    server = ThreadingHTTPServer(("127.0.0.1", port), ChronoLogHandler)
    print(f"ChronoLog running at http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        toggle_site_blocker(False)
        print("\nChronoLog stopped.")