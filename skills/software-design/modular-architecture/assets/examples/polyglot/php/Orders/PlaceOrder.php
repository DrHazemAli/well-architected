<?php
namespace App\Orders;

use App\Ledger\GeneralLedger;

final class PlaceOrder
{
    public function run(string $id): string { return (new GeneralLedger())->post($id); }
}
