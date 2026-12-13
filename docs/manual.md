# ecosystem-rankings

Build your own developer-tool rankings with a configurable GitHub collector,
historical Stars snapshots, and an embeddable Web Component.

**[Explore the live Radar example](https://clang-engineer.github.io/radar/)**

- Discover repositories by topic, search query, or curated list.
- Compare cumulative Stars and growth over configurable periods.
- Publish rankings on your own site using GitHub Actions.

**Early preview:** GitHub Topic and repository keyword discovery; not yet published to npm.

## Try it

```sh
npm install --save-dev github:clang-engineer/ecosystem-rankings
npx ecosystem-rankings init
# edit ecosystems.yml
GITHUB_TOKEN=... npx ecosystem-rankings collect
```

`init` adds `ecosystems.yml` and `.github/workflows/ecosystem-rankings.yml` to an existing site without overwriting files. The workflow invokes the reusable GitHub Action and commits `data/rankings.json` and `data/history.json` when changed.

The viewer reads the generated JSON. For an existing Jekyll site, place the markup in a dedicated tab or include:

```html
<ecosystem-rankings src="/data/rankings.json"></ecosystem-rankings>
<script type="module" src="https://cdn.jsdelivr.net/gh/clang-engineer/ecosystem-rankings@main/viewer/element.js"></script>
```

Set the initial Viewer period in `ecosystems.yml`: `viewer.default_period: 7`. The collector includes this setting in the generated JSON; the Viewer reads it automatically. `0` means cumulative all-time Stars. Users can change periods in the Viewer. Period rankings appear only after sufficient history has accumulated.

For production, pin the Action and CDN URL to a release or commit SHA.

## Ranking semantics

- **All:** current cumulative GitHub Stars.
- **Numeric periods:** current Stars minus the most recent snapshot at or before the requested number of days ago.
- Missing history means **collecting**, not zero growth. Defaults: `periods: [7, 30, 0]`, `viewer.default_period: 0`.
- Topic and keyword searches discover candidates. Previously discovered repositories from the last generated rankings JSON are refreshed and retained even when they drop out of search results. A repository that has never been discovered cannot appear in growth rankings.
- npm, Gradle, and Pi-specific collectors are future work.

The project is a reusable collector + Web Component, not a hosted ranking service. Each user runs the Action in their own repository and chooses their own topics.

## Installation notes

1. Install the package from GitHub (npm registry release is not available yet).
2. Run `npx ecosystem-rankings init` from the **existing site repository**; this creates the config and workflow files.
3. Edit `ecosystems.yml`, commit, and push. Enable GitHub Actions and allow workflows to write repository contents.
4. Run the `Update Ecosystem Rankings` workflow once from the Actions tab. Its output appears under `data/`.
5. Embed the viewer with a `src` pointing at the generated JSON URL.

This is an early preview. GitHub Topic search can miss repositories without the tag, and week/month rankings are only for repositories included in the cumulative-Stars search window. GitHub API and live site deployment have not yet been end-to-end verified.

## Repository ownership

The package repository contains only reusable code and templates. Each consumer repository owns its own `ecosystems.yml`, `.github/workflows/ecosystem-rankings.yml`, `data/rankings.json`, and `data/history.json`. For example, the author's blog runs the collector inside `clang-engineer.github.io`; no collection job is scheduled in this package repository.

## Topic discovery + explicit repositories

A category may combine GitHub Topic discovery with known repositories that do not use the expected topic:

```json
{
  "ecosystems": [
    {
      "id": "terminal-file-managers",
      "name": "Terminal File Managers",
      "source": "github",
      "topic": "terminal-file-manager",
      "limit": 30,
      "repositories": ["sxyazi/yazi", "ranger/ranger", "gokcehan/lf"]
    }
  ]
}
```

Explicit repositories are fetched individually, merged case-insensitively with topic results, deduplicated, and sorted by cumulative Stars. You can omit `topic` and specify only `repositories`. Each additional repository consumes a GitHub API request.

## YAML configuration

See [YAML configuration in the README](../README.md#yaml-configuration).

## Discovery modes and exclusions

Set `discovery: curated` to rank **only** the explicitly listed `repositories` (recommended for narrowly defined categories). Use `discovery: topic` to merge GitHub Topic search results with the explicit list. The default is `topic` when a topic is provided, otherwise `curated`.

```yaml
  - id: tmux-plugins
    name: tmux Plugins
    source: github
    discovery: curated
    repositories:
      - tmux-plugins/tpm
      - tmux-plugins/tmux-yank
    exclude:
      - some-owner/unrelated-repository
```

`exclude` removes repositories case-insensitively, including explicitly listed repositories. Curated rankings prioritize category precision over exhaustive discovery; maintainers should review and expand their lists periodically.

## Automatic discovery with multiple queries

`discovery: topic` combines a GitHub Topic search with additional GitHub repository search queries. `repositories` remains an optional inclusion list for major projects missing from searches, and `exclude` removes known mismatches. Results are deduplicated case-insensitively and sorted by Stars.

```yaml
- id: tmux-plugins
  name: tmux Plugins
  source: github
  discovery: topic
  topic: tmux-plugin
  searches:
    - "tmux plugin in:name,description"
  limit: 100
  repositories:
    - tmux-plugins/tpm
  exclude:
    - some-owner/unrelated-project
```

Search results are candidates rather than guaranteed category members. GitHub repository search may include adjacent tools; use targeted queries and `exclude` to improve precision. Each query uses a GitHub Search API request and is subject to rate limits.

For recurring classes of mismatches, set `exclude_patterns` to a list of regular expression strings. Each pattern is matched case-insensitively against the repository name and description separately. The filter applies to search results, explicit repositories, and retained results before ranking and recording new Stars snapshots. In YAML, use single quotes to preserve backslashes, for example `exclude_patterns: ['^awesome-', '\btheme generator\b']`.

## Reliable collection and publication

Repository search discovers candidates. A successful HTTP response is still checked for incomplete results, malformed item data, and pagination anomalies. Discovery and validation failures do not replace the previous rankings or history.

Use publication checks to catch a successful search that no longer finds representative tools:

```yaml
quality:
  reject_empty: true
  max_drop_fraction: 0.5
owner_refresh_limit: 20
ecosystems:
  - id: cli-search-tools
    name: CLI Search & Interaction
    source: github
    discovery: topic
    retain_previous: validated
    searches:
      - '"fuzzy finder" in:description'
    expected_repositories:
      - junegunn/fzf
    min_stars: 1000
    limit: 100
```

`expected_repositories` is an assertion on the final eligible results. It does not add repositories to discovery or bypass filters. Use `repositories` only for reviewed exceptions whose metadata cannot identify their category. An expected repository that becomes archived, drops below the Stars threshold, or changes role requires a policy review.

`quality.reject_empty` rejects an empty category unless that category explicitly sets `allow_empty: true`. This exception is useful when no active repository currently meets the category's threshold. The threshold is not automatically relaxed to populate a category.

`quality.max_drop_fraction` rejects a count decrease beyond the configured fraction when the category's classification policy is unchanged. It compares against the previous `policyHash`; a deliberate query or filter change establishes a new baseline. This is a publication check, not a minimum size requirement for a useful ecosystem.

### Retaining previously discovered repositories

- `retain_previous: false` rebuilds membership using the current discovery results.
- `retain_previous: true` preserves the legacy behavior of retaining eligible previous entries.
- `retain_previous: validated` retains entries only when the previous category has the same collector policy hash. Older output without this evidence, or output produced under different discovery and filtering rules, is not imported automatically.

Eligible previous repositories are refreshed in order of their last observation, with a shared budget of 24 distinct repositories per run. Metadata obtained by another category in the same run is reused. Confirmed archives, forks, removed repositories, exclusions, and minimum Stars rules still apply.

Each GitHub item records `lastObservedAt` and `stale`. An entry retained without refreshing its metadata has `stale: true`; its last known Stars remain visible, but it produces no new daily history observation and no period growth figure. This preserves known membership without presenting old measurements as new ones. When a repository appears in multiple categories, its last observation in the run is shared by every category and recorded once in history.

`owner_refresh_limit` limits optional owner-profile refreshes to 0–100 per run (default 100). These enrichments run after the core publication checks and are not required for repository discovery.

### Herdr manifest validation

Set `validation: herdr-plugin` on a GitHub category to admit repositories only after checking a distributable `herdr-plugin.toml` at the root or in a subdirectory. The validator parses TOML, checks required metadata and executable entrypoints, and records manifest paths and the Git tree SHA in each item's `validation` evidence.

The GitHub Topic is a discovery hint, not an installation requirement. A standalone application may provide a valid Herdr plugin in a subdirectory. External-host extensions without a Herdr manifest do not qualify for this validator. Fixture and documentation templates are excluded; installable plugin example collections can be identified separately in the evidence.

Checks use immutable blob SHAs from the inspected tree. Unchanged trees reuse previous successful manifest checks. Incomplete trees and transport failures stop collection; they are not interpreted as proof that a plugin is absent. A rejected manifest includes a reason in the validator result. Static validation does not execute code or guarantee installation success or version compatibility.

See the official [Herdr plugin reference](https://herdr.dev/tui/docs/plugins/) and [marketplace rules](https://herdr.dev/tui/docs/marketplace/) for the distinction between plugin installation and marketplace listing.

## Historical Stars pilot (not enabled in production)

`src/stargazers-pilot.js` exposes `estimateRecentStars` to inspect a limited number of GitHub Stargazers API pages (dated `starred_at` responses). It returns `retainedStarsAdded` only when the requested period is fully covered within the page budget; otherwise it returns `null` and `complete: false`. This is **not** the net change in Stars: unstar events are not recoverable. It does not alter `history.json`, `rankings.json`, or the Viewer, and should not be mixed into snapshot-based growth rankings without an explicit metric label and validation.
