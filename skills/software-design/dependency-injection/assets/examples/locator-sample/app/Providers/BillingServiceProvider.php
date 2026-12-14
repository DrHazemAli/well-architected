<?php
// Laravel service provider: a composition root, allowed by default.
namespace App\Providers;

use Illuminate\Support\ServiceProvider;

class BillingServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(InvoiceNumbers::class, fn ($app) => new InvoiceNumbers($app->make(Connection::class)));
    }
}
