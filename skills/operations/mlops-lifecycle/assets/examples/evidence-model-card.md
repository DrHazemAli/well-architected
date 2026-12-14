# Model card: fraud-scorer 2.3.0

## Intended use

Score card-not-present transactions for fraud risk in the payments API.

## Evaluation

Offline suite `offline-fraud-v2`; AUC 0.93 (minimum 0.90), recall at fixed FPR 0.71 (minimum 0.70).

## Limitations

Trained on 2026-01-15 data; re-evaluate after a material shift in merchant mix or chargeback policy.
