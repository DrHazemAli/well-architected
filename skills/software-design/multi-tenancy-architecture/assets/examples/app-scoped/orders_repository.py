# Every query on a tenant-scoped table binds the tenant from the request context.
LIST_ORDERS = """
    SELECT o.id, o.total, c.name
    FROM orders o
    JOIN customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id
    WHERE o.tenant_id = %(tenant_id)s
    ORDER BY o.id DESC
    LIMIT 50
"""


def items_for(cursor, tenant_id, order_ids):
    cursor.execute(
        "SELECT order_id, sku, qty FROM order_items "
        "WHERE tenant_id = %s AND order_id = ANY(%s)",
        (tenant_id, order_ids),
    )
    return cursor.fetchall()


def country_names(cursor):
    cursor.execute("SELECT code, name FROM countries ORDER BY code")  # global table: not tenant-scoped
    return cursor.fetchall()
