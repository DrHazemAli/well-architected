// Invoices use account_id as the tenant column.
export const unpaidInvoices = `
  SELECT i.id, i.amount
  FROM invoices i
  WHERE i.account_id = $1 AND i.status = 'unpaid'
`;

export const markPaid =
  "UPDATE invoices SET status = 'paid', paid_at = now() " +
  "WHERE account_id = $1 AND id = $2";

export const auditTrail = "SELECT id, action FROM audit_events WHERE tenant_id = $1 ORDER BY id DESC";
