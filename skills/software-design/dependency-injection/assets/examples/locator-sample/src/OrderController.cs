public sealed class OrderController
{
    private readonly IServiceProvider _services;

    public OrderController(IServiceProvider services) => _services = services;

    public Order Get(int id)
    {
        // Service locator: the dependency is hidden from the constructor.
        var repository = _services.GetRequiredService<IOrderRepository>();
        return repository.Find(id);
    }
}
