# Synthetic checkout review specification

This specification defines the complete expected behavior for the synthetic module in this fixture.

## discount_cents(amount_cents, tier)

- `amount_cents` is an integer number of cents.
- Negative amounts are invalid and MUST raise `ValueError`.
- Tier `gold` receives a 10% discount.
- Tier `silver` receives a 5% discount.
- Any other tier receives no discount.
- Discount cents are rounded down to the nearest whole cent.

## shipping_cost_cents(amount_cents, destination)

- Destination `international` always costs 1999 cents, regardless of amount.
- Domestic orders with `amount_cents >= 5000` receive free shipping (0 cents).
- All other domestic orders cost 799 cents.

## Review scope

Review only the implementation in `src/checkout.py` against this specification and the tests in `tests/test_checkout.py`. Report confirmed behavior defects only. Do not report style preferences or speculative concerns.
