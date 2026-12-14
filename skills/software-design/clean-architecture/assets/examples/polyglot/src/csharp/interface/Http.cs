namespace shop.interface;

using shop.application;

public class Http {
    public void Post() => new PlaceOrder().Execute();
}
