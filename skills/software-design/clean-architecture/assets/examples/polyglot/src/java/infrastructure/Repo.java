package shop.infrastructure;

import shop.application.PlaceOrder;

public class Repo {
    public void save() { new PlaceOrder().execute(); }
}
