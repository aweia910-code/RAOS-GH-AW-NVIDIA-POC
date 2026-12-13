"""Synthetic checkout helpers for the isolated GH-AW review POC."""


def discount_cents(amount_cents: int, tier: str) -> int:
    """Return the discount amount in cents."""
    if amount_cents < 0:
        return 0
    rate = {"gold": 10, "silver": 5}.get(tier, 0)
    return amount_cents * rate // 100


def shipping_cost_cents(amount_cents: int, destination: str) -> int:
    """Return the shipping fee in cents."""
    if destination == "international":
        return 1999
    if amount_cents > 5000:
        return 0
    return 799
