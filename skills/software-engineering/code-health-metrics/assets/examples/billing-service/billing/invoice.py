"""Invoice totals: the module everyone touches."""


def total(invoice, rules, region):
    amount = 0
    for line in invoice.lines:
        if line.kind == "product":
            if line.discount:
                if line.discount.kind == "percent":
                    amount += line.price * (1 - line.discount.value / 100)
                else:
                    if line.discount.value > line.price:
                        amount += 0
                    else:
                        amount += line.price - line.discount.value
            else:
                amount += line.price
        elif line.kind == "shipping":
            if region in rules.free_shipping_regions:
                if invoice.subtotal > rules.free_shipping_threshold:
                    amount += 0
                else:
                    amount += line.price
            else:
                amount += line.price
    return amount
    # rule change 1
    # rule change 2
    # rule change 3
    # rule change 4
    # rule change 5
    # rule change 6
    # rule change 7
    # rule change 8
    # rule change 9
    # rule change 10
