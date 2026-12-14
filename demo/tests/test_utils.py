"""Tests for forest habitat scoring and reporting."""

from demo.src.utils import format_report, habitat_value, summarize_habitat, valid_observation


def test_habitat_value_rewards_native_canopy_species():
    assert habitat_value({
        "species": "red oak",
        "count": 7,
        "native": True,
        "canopy_layer": "canopy",
        "threat_score": 1,
    }) == 11


def test_summarize_habitat_ignores_invalid_observations():
    report = summarize_habitat([
        {"species": "", "count": 5},
        {"species": "red oak", "count": 7, "native": True, "canopy_layer": "canopy"},
    ], target_health_score=8)
    assert [observation["species"] for observation in report["observations"]] == ["red oak"]


def test_target_is_a_stopping_rule_and_allows_overshoot():
    observations = [
        {"species": "lichen", "count": 1},
        {"species": "oak", "count": 7},
        {"species": "pine", "count": 5},
    ]
    # Default bonuses add three points. Take 10 and 8, then stop before 4.
    report = summarize_habitat(observations, target_health_score=15)
    assert report["score"] == 18
    assert [item["species"] for item in report["observations"]] == ["oak", "pine"]
    exact = summarize_habitat(observations, target_health_score=10)
    assert exact["observations"] == [observations[1]]


def test_valid_observation_requires_count():
    assert valid_observation({"species": "lichen", "count": 0}) is False


def test_format_report_summarizes_observations():
    result = format_report({
        "score": 11,
        "target": 25,
        "observations": [{"species": "red oak"}],
    }, title="Forest")
    assert result == "Forest: habitat score 11/25 from red oak"
