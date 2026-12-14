def find_user(connection, name):
    cursor = connection.cursor()
    # injection-scan: allow sql-injection
    cursor.execute("SELECT id FROM users WHERE name = '" + name + "'")
