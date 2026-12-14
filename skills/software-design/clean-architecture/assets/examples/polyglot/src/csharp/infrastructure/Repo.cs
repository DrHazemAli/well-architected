namespace shop.infrastructure;

using shop.application;

public class Repo {
    public void Save() => new PlaceOrder().Execute();
}
