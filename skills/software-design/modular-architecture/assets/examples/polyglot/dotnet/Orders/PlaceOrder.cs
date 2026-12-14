using System;
using Shop.Ledger;

namespace Shop.Orders;

public sealed class PlaceOrder
{
    public string Run(string id) => new GeneralLedger().Post(id);
}
