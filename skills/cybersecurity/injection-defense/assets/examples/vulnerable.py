import os
import pickle


def find_user(connection, name):
    cursor = connection.cursor()
    cursor.execute("SELECT id FROM users WHERE name = '" + name + "'")
    return cursor.fetchone()


def convert(command):
    os.system("convert " + command)


def load(blob):
    return pickle.loads(blob)
