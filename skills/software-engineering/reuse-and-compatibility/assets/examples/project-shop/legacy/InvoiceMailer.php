<?php
// Example input for reuse_scan.py (read as text). Sends invoice emails.

final class InvoiceMailer
{
    public function sendInvoiceEmail(string $to, string $invoiceNumber): bool
    {
        return mail($to, "Invoice {$invoiceNumber}", "Your invoice {$invoiceNumber} is attached.");
    }
}
