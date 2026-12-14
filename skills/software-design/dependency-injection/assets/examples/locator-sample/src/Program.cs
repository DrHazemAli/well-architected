// Composition root: resolving here is expected (allowed by default).
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddScoped<IOrderRepository, SqlOrderRepository>();
builder.Services.AddSingleton<IClock>(sp => new SystemClock(sp.GetRequiredService<ILogger<SystemClock>>()));
