# Forest Repo Demo Architecture

The [CLI](../src/main.py) accepts one optional file path. It calls
`load_config()` with no arguments, so it always uses the
[defaults](../src/config.py). The loader also accepts an override path
when called directly. No CLI option selects one.

## From input to output

1. Read the `observations` array from the [JSON file](../sample-observations.json).
   An omitted or nonexistent file produces an empty report.
2. [Filter](../src/utils.py) for a nonempty species and a positive count.
   This assumes a well-formed input with numeric counts.
3. Rank by habitat value, highest first. Each value includes the count,
   native and canopy adjustments, and a threat penalty, with a floor of zero.
4. Include whole observations until the running total reaches or exceeds
   the target or the list runs out. Print the integer score, target and
   selected species. The [tests](../tests/test_utils.py) cover this rule.

`max_invasive_pressure` exists in the defaults. The CLI passes only the
target to the scoring function. The [draft import notes](api-guide.md)
leave further checks open.
