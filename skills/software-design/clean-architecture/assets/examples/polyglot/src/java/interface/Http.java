package shop.interface;

import shop.application.PlaceOrder;

public class Http {
    public void post() { new PlaceOrder().execute(); }
}
