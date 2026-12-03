import hashlib
import json
import os
import sqlite3
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

DB_FILE = "chronolog.db"
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")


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
            reminders_enabled INTEGER DEFAULT 1,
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
            tag TEXT DEFAULT 'Untagged',
            duration_minutes INTEGER NOT NULL,
            status TEXT NOT NULL,
            session_date TEXT NOT NULL,
            start_time TEXT,
            end_time TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS schedules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,
            active_days TEXT NOT NULL,
            tag TEXT DEFAULT 'Untagged',
            is_active INTEGER DEFAULT 1,
            paused_until TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            color TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    """)

    # Safe migrations for existing V1 databases
    for migration in [
        "ALTER TABLE users ADD COLUMN full_name TEXT",
        "ALTER TABLE users ADD COLUMN reminders_enabled INTEGER DEFAULT 1",
        "ALTER TABLE focus_sessions ADD COLUMN tag TEXT DEFAULT 'Untagged'",
        "ALTER TABLE focus_sessions ADD COLUMN start_time TEXT",
        "ALTER TABLE focus_sessions ADD COLUMN end_time TEXT"
    ]:
        try:
            cur.execute(migration)
        except sqlite3.OperationalError:
            pass

    conn.commit()
    conn.close()


def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def get_week_streak(cur, user_id: int) -> list:
    """Returns 7 booleans [Mon..Sun] for the current week showing days with focus."""
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    week_days = []
    for i in range(7):
        d = monday + timedelta(days=i)
        cur.execute("""
            SELECT COALESCE(SUM(duration_minutes), 0) AS total
            FROM focus_sessions
            WHERE user_id = ? AND status = 'completed' AND session_date = ?
        """, (user_id, d.isoformat()))
        week_days.append(cur.fetchone()["total"] > 0)
    return week_days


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
        qs = parse_qs(parsed.query)

        if path.startswith("/api/state/"):
            user_id = int(path.split("/")[-1])
            self.handle_app_state(user_id)
            return

        if path.startswith("/api/insights/"):
            user_id = int(path.split("/")[-1])
            view = qs.get("view", ["day"])[0]
            ref_date = qs.get("date", [date.today().isoformat()])[0]
            self.handle_insights(user_id, view, ref_date)
            return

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
            ".png": "image/png",
            ".otf": "font/otf"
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
        elif path == "/api/schedules":
            self.handle_save_schedule(data)
        elif path == "/api/schedules/pause":
            self.handle_pause_schedule(data)
        elif path == "/api/schedules/delete":
            self.handle_delete_schedule(data)
        elif path == "/api/profile/reminders":
            self.handle_toggle_reminders(data)
        elif path == "/api/tags":
            self.handle_save_tag(data)
        else:
            self.send_json(404, {"error": "Endpoint not found"})

    def handle_register(self, data: dict):
        full_name = data.get("full_name", "").strip()
        username = data.get("username", "").strip()
        email = data.get("email", "").strip().lower()
        password = data.get("password", "")

        if not username or not email or not password:
            self.send_json(400, {"error": "Username, email, and password are required."})
            return

        display_name = full_name or username.capitalize()
        created_at = datetime.now().isoformat()

        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                "INSERT INTO users (full_name, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                (display_name, username, email, hash_password(password), created_at)
            )
            user_id = cur.lastrowid
            cur.execute("INSERT INTO goals (user_id) VALUES (?)", (user_id,))
            conn.commit()
            self.send_json(201, {
                "user_id": user_id,
                "full_name": display_name,
                "username": username,
                "email": email,
                "created_at": created_at
            })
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
            "SELECT id, full_name, username, email, created_at FROM users WHERE (username = ? OR email = ?) AND password_hash = ?",
            (username, username.lower(), hash_password(password))
        )
        user = cur.fetchone()
        conn.close()

        if not user:
            self.send_json(401, {"error": "Invalid username/email or password."})
            return

        self.send_json(200, {
            "user_id": user["id"],
            "full_name": user["full_name"] or user["username"].capitalize(),
            "username": user["username"],
            "email": user["email"],
            "created_at": user["created_at"]
        })

    def handle_save_tag(self, data: dict):
        user_id = data.get("user_id")
        tag_id = data.get("id")
        name = (data.get("name") or "").strip()
        color = (data.get("color") or "#8b5cf6").strip()

        if not user_id or not name:
            self.send_json(400, {"error": "Tag name is required."})
            return

        conn = get_db()
        cur = conn.cursor()
        if tag_id:
            cur.execute(
                "UPDATE tags SET name = ?, color = ? WHERE id = ? AND user_id = ?",
                (name, color, tag_id, user_id)
            )
        else:
            cur.execute(
                "INSERT INTO tags (user_id, name, color, created_at) VALUES (?, ?, ?, ?)",
                (user_id, name, color, datetime.now().isoformat())
            )
            tag_id = cur.lastrowid
        conn.commit()
        conn.close()
        self.send_json(200, {"ok": True, "tag": {"id": tag_id, "name": name, "color": color}})

    def handle_save_session(self, data: dict):
        user_id = data.get("user_id")
        mode = data.get("mode", "Pomodoro")
        task_label = data.get("task_label", "Focus Session").strip() or "Focus Session"
        tag = data.get("tag", "Untagged").strip() or "Untagged"
        duration_minutes = float(data.get("duration_minutes", 0))
        start_time = data.get("start_time", "")
        end_time = data.get("end_time", "")

        if not user_id or duration_minutes <= 0:
            self.send_json(400, {"error": "Valid user_id and duration_minutes required."})
            return

        today_str = date.today().isoformat()
        conn = get_db()
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO focus_sessions
            (user_id, mode, task_label, tag, duration_minutes, status, session_date, start_time, end_time, created_at)
            VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?)
        """, (user_id, mode, task_label, tag, duration_minutes, today_str, start_time, end_time, datetime.now().isoformat()))
        conn.commit()
        conn.close()
        self.send_json(201, {"message": "Session logged"})

    def handle_update_goals(self, data: dict):
        user_id = data.get("user_id")
        daily = int(data.get("daily_minutes", 180))
        conn = get_db()
        cur = conn.cursor()
        cur.execute("""
            UPDATE goals
            SET daily_minutes = ?, weekly_minutes = ?, monthly_minutes = ?
            WHERE user_id = ?
        """, (daily, daily * 7, daily * 30, user_id))
        conn.commit()
        conn.close()
        self.send_json(200, {"message": "Daily goal updated"})

    def handle_save_schedule(self, data: dict):
        user_id = data.get("user_id")
        schedule_id = data.get("id")
        title = data.get("title", "").strip()
        start_time = data.get("start_time", "").strip()
        end_time = data.get("end_time", "").strip()
        active_days = data.get("active_days", "1,2,3,4,5,6,7")
        tag = data.get("tag", "Untagged").strip() or "Untagged"

        if not user_id or not title or not start_time or not end_time:
            self.send_json(400, {"error": "All schedule fields are required."})
            return

        conn = get_db()
        cur = conn.cursor()
        if schedule_id:
            cur.execute("""
                UPDATE schedules
                SET title = ?, start_time = ?, end_time = ?, active_days = ?, tag = ?
                WHERE id = ? AND user_id = ?
            """, (title, start_time, end_time, active_days, tag, schedule_id, user_id))
        else:
            cur.execute("""
                INSERT INTO schedules (user_id, title, start_time, end_time, active_days, tag, is_active, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?)
            """, (user_id, title, start_time, end_time, active_days, tag, datetime.now().isoformat()))
        conn.commit()
        conn.close()
        self.send_json(200, {"message": "Schedule saved"})

    def handle_pause_schedule(self, data: dict):
        schedule_id = data.get("id")
        user_id = data.get("user_id")
        is_active = int(data.get("is_active", 0))
        pause_mode = data.get("pause_mode", "indefinite")

        paused_until = None
        if not is_active:
            if pause_mode == "today":
                paused_until = date.today().isoformat()
            elif pause_mode == "week":
                paused_until = (date.today() + timedelta(days=7)).isoformat()
            else:
                paused_until = "INDEFINITE"

        conn = get_db()
        cur = conn.cursor()
        cur.execute("""
            UPDATE schedules SET is_active = ?, paused_until = ?
            WHERE id = ? AND user_id = ?
        """, (is_active, paused_until, schedule_id, user_id))
        conn.commit()
        conn.close()
        self.send_json(200, {"message": "Schedule updated"})

    def handle_delete_schedule(self, data: dict):
        schedule_id = data.get("id")
        user_id = data.get("user_id")
        conn = get_db()
        cur = conn.cursor()
        cur.execute("DELETE FROM schedules WHERE id = ? AND user_id = ?", (schedule_id, user_id))
        conn.commit()
        conn.close()
        self.send_json(200, {"message": "Schedule deleted"})

    def handle_toggle_reminders(self, data: dict):
        user_id = data.get("user_id")
        enabled = int(data.get("reminders_enabled", 1))
        conn = get_db()
        cur = conn.cursor()
        cur.execute("UPDATE users SET reminders_enabled = ? WHERE id = ?", (enabled, user_id))
        conn.commit()
        conn.close()
        self.send_json(200, {"reminders_enabled": enabled})

    def handle_app_state(self, user_id: int):
        today_str = date.today().isoformat()
        conn = get_db()
        cur = conn.cursor()

        # Auto-resume expired temporary pauses
        cur.execute("""
            UPDATE schedules SET is_active = 1, paused_until = NULL
            WHERE user_id = ? AND is_active = 0 AND paused_until != 'INDEFINITE' AND paused_until < ?
        """, (user_id, today_str))
        conn.commit()

        cur.execute(
            "SELECT full_name, username, email, reminders_enabled, created_at FROM users WHERE id = ?",
            (user_id,)
        )
        user = dict(cur.fetchone())
        if not user.get("full_name"):
            user["full_name"] = user["username"].capitalize()

        cur.execute("SELECT daily_minutes FROM goals WHERE user_id = ?", (user_id,))
        goal_row = cur.fetchone()
        daily_goal = goal_row["daily_minutes"] if goal_row else 180

        cur.execute("""
            SELECT COALESCE(SUM(duration_minutes), 0) AS total
            FROM focus_sessions WHERE user_id = ? AND status = 'completed' AND session_date = ?
        """, (user_id, today_str))
        today_minutes = cur.fetchone()["total"]

        cur.execute("""
            SELECT COALESCE(SUM(duration_minutes), 0) AS total
            FROM focus_sessions WHERE user_id = ? AND status = 'completed'
        """, (user_id,))
        lifetime_minutes = cur.fetchone()["total"]

        cur.execute("SELECT * FROM schedules WHERE user_id = ? ORDER BY start_time ASC", (user_id,))
        schedules = [dict(row) for row in cur.fetchall()]

        cur.execute("SELECT id, name, color FROM tags WHERE user_id = ? ORDER BY id ASC", (user_id,))
        tags = [dict(r) for r in cur.fetchall()]

        week_streak = get_week_streak(cur, user_id)
        conn.close()

        self.send_json(200, {
            "user": user,
            "daily_goal": daily_goal,
            "today_minutes": today_minutes,
            "lifetime_minutes": lifetime_minutes,
            "week_streak": week_streak,
            "schedules": schedules,
            "tags": tags
        })

    def handle_insights(self, user_id: int, view: str, ref_date_str: str):
        ref = date.fromisoformat(ref_date_str)
        conn = get_db()
        cur = conn.cursor()

        cur.execute("SELECT daily_minutes FROM goals WHERE user_id = ?", (user_id,))
        goal_row = cur.fetchone()
        daily_goal = goal_row["daily_minutes"] if goal_row else 180

        if view == "week":
            start_d = ref - timedelta(days=ref.weekday())
            end_d = start_d + timedelta(days=6)
            target_minutes = daily_goal * 7
            days_count = 7
        elif view == "month":
            start_d = ref.replace(day=1)
            next_month = (start_d.replace(day=28) + timedelta(days=4)).replace(day=1)
            end_d = next_month - timedelta(days=1)
            days_count = (end_d - start_d).days + 1
            target_minutes = daily_goal * days_count
        else:
            start_d = ref
            end_d = ref
            target_minutes = daily_goal
            days_count = 1

        cur.execute("""
            SELECT COALESCE(SUM(duration_minutes), 0) AS total
            FROM focus_sessions
            WHERE user_id = ? AND status = 'completed' AND session_date BETWEEN ? AND ?
        """, (user_id, start_d.isoformat(), end_d.isoformat()))
        total_minutes = cur.fetchone()["total"]

        cur.execute("""
            SELECT COALESCE(tag, 'Untagged') AS tag, COALESCE(SUM(duration_minutes), 0) AS total
            FROM focus_sessions
            WHERE user_id = ? AND status = 'completed' AND session_date BETWEEN ? AND ?
            GROUP BY tag ORDER BY total DESC
        """, (user_id, start_d.isoformat(), end_d.isoformat()))
        tags = [dict(r) for r in cur.fetchall()]

        cur.execute("""
            SELECT id, mode, task_label, tag, duration_minutes, start_time, end_time, session_date
            FROM focus_sessions
            WHERE user_id = ? AND status = 'completed' AND session_date BETWEEN ? AND ?
            ORDER BY id DESC
        """, (user_id, start_d.isoformat(), end_d.isoformat()))
        sessions = [dict(r) for r in cur.fetchall()]

        conn.close()
        self.send_json(200, {
            "view": view,
            "start_date": start_d.isoformat(),
            "end_date": end_d.isoformat(),
            "total_minutes": total_minutes,
            "target_minutes": target_minutes,
            "days_count": days_count,
            "tags": tags,
            "sessions": sessions
        })


if __name__ == "__main__":
    init_db()
    port = 8000
    server = ThreadingHTTPServer(("127.0.0.1", port), ChronoLogHandler)
    print(f"ChronoLog V2 running at http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nChronoLog stopped.")