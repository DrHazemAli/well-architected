export function findUser(
  db: { query(sql: string, params: unknown[]): unknown },
  id: string,
): unknown {
  return db.query("SELECT id FROM users WHERE id = $1", [id]);
}

export function setText(element: HTMLElement, value: string): void {
  element.textContent = value;
}
