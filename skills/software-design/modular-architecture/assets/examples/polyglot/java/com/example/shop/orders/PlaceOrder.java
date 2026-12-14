package com.example.shop.orders;

import com.example.shop.ledger.Ledger;
import java.util.List;

public final class PlaceOrder {
    public List<String> run(String id) { return List.of(new Ledger().post(id)); }
}
