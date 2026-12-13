"""Expected behavior examples for the synthetic checkout review fixture."""

import pytest

from src.checkout import discount_cents, shipping_cost_cents


def test_gold_discount_is_ten_percent():
    assert discount_cents(10_000, "gold") == 1_000


def test_silver_discount_rounds_down_to_whole_cents():
    assert discount_cents(9_999, "silver") == 499


def test_unknown_tier_has_no_discount():
    assert discount_cents(10_000, "bronze") == 0


def test_negative_amount_is_rejected():
    with pytest.raises(ValueError):
        discount_cents(-1, "gold")


def test_domestic_free_shipping_includes_exact_threshold():
    assert shipping_cost_cents(5_000, "domestic") == 0


def test_domestic_shipping_below_threshold_is_paid():
    assert shipping_cost_cents(4_999, "domestic") == 799


def test_international_shipping_is_fixed():
    assert shipping_cost_cents(20_000, "international") == 1_999
