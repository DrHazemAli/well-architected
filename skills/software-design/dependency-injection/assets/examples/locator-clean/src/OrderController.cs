// Constructor injection: every dependency is visible in the signature.
public sealed class OrderController(IOrderRepository repository)
{
    public Order Get(int id) => repository.Find(id);
}
