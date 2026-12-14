<?php
namespace App\Http;

class InvoiceController
{
    public function show(int $id)
    {
        // Service locator inside application code.
        $invoices = app(InvoiceRepository::class);
        return $invoices->find($id);
    }
}
