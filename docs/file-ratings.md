# What happened to file ratings?

CanopyTag once asked authors to rate each file from 1 to 5 on four
dimensions. A complete set added up to 20. The aim was to help a reader
choose between conflicting sources and spot files that needed work.

A total could hide one failed requirement. It also left the next reader
guessing which version was tested or what changed. [Guided review](cli-cheatsheet.md#review-without-scoring)
keeps the questions and points to evidence.

| Original dimension | Ask now | Useful evidence |
| --- | --- | --- |
| Validity | Which claim holds here? | A result and its conditions |
| Clarity | Where does this rule apply? | One covered case and one exception |
| Completeness | Which promise remains unverified? | A check with a missing or failed result |
| Stability | What changed since the decision? | The affected passage and a correction |

**Authority still matters.** Idea (1), Blueprint (2), Guideline (3),
Specification (4) and Standard (5) describe a source's role within a scope.
An unranked test report can still settle what happened in a trial.

**Leave one useful link.** When a correction changes what someone should do,
update the passage they will find first or leave one finding pointing to
the deciding source. Check that the link reaches the right section.
Skip the extra note when the existing wording already covers it.

**Historical ratings remain available.** Use **Settings → Show legacy
ratings** in the browser, `--ratings` on `context`, `query`, `compare` or
`health`, or `ratings: true` on the corresponding MCP read. See the
[reference](reference.md#scoring-conventions) for compatibility details.
