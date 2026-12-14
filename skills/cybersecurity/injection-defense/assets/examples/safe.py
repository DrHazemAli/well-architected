import subprocess


def find_user(connection, user_id):
    cursor = connection.cursor()
    cursor.execute("SELECT id, name FROM users WHERE id = ?", (user_id,))
    return cursor.fetchone()


def git_status():
    subprocess.run(["git", "status"], check=True)
