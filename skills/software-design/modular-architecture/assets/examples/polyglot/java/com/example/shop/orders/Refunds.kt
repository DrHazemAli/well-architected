package com.example.shop.orders

import com.example.shop.ledger.Ledger as GeneralLedger

class Refunds { fun refund(id: String) = GeneralLedger().post(id) }
