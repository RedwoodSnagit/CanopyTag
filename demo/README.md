# forest_repo_demo

Why does this forest report show **30/25**? Follow one question from a
search result to a test. Run these commands from the CanopyTag source checkout.
The test files are included in Git and omitted from the npm package.

```sh
python -m demo.src.main demo/sample-observations.json
node bin/canopytag.mjs query --repo demo --search "Why does the habitat score exceed the target?" --limit 3
node bin/canopytag.mjs context --repo demo src/utils.py
```

The [default target](src/config.py) is 25. In
[`summarize_habitat`](src/utils.py), each observation contributes its full
value. The loop checks the running total **before** taking the next one.
The last observation takes the sample to 30. The
[regression test](tests/test_utils.py) uses a smaller example to show both
the overshoot and the stopping rule.

## Which source governs imports?

```sh
node bin/canopytag.mjs compare --repo demo docs/architecture.md docs/api-guide.md
```

The [architecture](docs/architecture.md) describes today's CLI. The
[import proposal](docs/api-guide.md) asks about future validation. Check
[what the CLI reads](src/main.py) before promising a feature. An open
finding in **Table → Activity** asks about the unused invasive pressure
setting. The decision is still open.

The example includes older review dates, pending feedback and a deprecated
packaging shim. A drift warning is a prompt to check the file. Leave scores
blank when you have no evidence for a dimension. From this directory you
can also run `python -m src.main sample-observations.json` with Python 3.10+.
