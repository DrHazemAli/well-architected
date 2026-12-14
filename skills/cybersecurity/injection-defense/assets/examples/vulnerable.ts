export function findUser(db: { query(sql: string): unknown }, name: string): unknown {
  return db.query(`SELECT id FROM users WHERE name = '${name}'`);
}

export function render(element: HTMLElement, value: string): void {
  element.innerHTML = value;
  document.write(value);
}

export function convert(command: string): void {
  require("child_process").exec("convert " + command);
}
