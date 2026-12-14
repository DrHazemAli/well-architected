// Queries that forget the tenant: every tenant's data leaks into one report.
class ReportService {
    static final String TOP_CUSTOMERS =
        "SELECT c.id, c.name, sum(o.total) FROM customers c " +
        "JOIN orders o ON o.customer_id = c.id " +
        "WHERE o.tenant_id = ? GROUP BY c.id, c.name";

    static final String ORDER_BY_ID = "SELECT id, total FROM orders WHERE id = ?";

    static final String SEARCH = """
        SELECT id FROM orders
        WHERE tenant_id = ? AND status = 'open' OR priority = 'high'
        """;
}
