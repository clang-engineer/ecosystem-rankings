# ecosystem-rankings

**Build and publish your own developer-tool rankings.**

[Explore the live Radar demo](https://clang-engineer.github.io/radar/)

Discover GitHub repositories, track Stars over time, and embed rankings on your own website.

## Highlights

- Configurable categories using topics, search queries, and curated lists.
- Historical snapshots for cumulative Stars and growth rankings.
- GitHub Actions collection in your own repository.
- Embeddable Web Component; no dedicated ranking server required.

## Quick start

Requires Node.js 20 or newer. Run these commands in your existing site repository.

```sh
npm install --save-dev github:clang-engineer/ecosystem-rankings
npx ecosystem-rankings init
# edit ecosystems.yml
GITHUB_TOKEN=... npx ecosystem-rankings collect
```

The init command creates the configuration and workflow without overwriting existing files. Commit the configuration, enable Actions with repository write permissions, and run the Update Ecosystem Rankings workflow. The consumer repository owns its configuration and generated data.

Embed the generated rankings:

```html
<ecosystem-rankings src="/data/rankings.json"></ecosystem-rankings>
<script type="module" src="https://cdn.jsdelivr.net/gh/clang-engineer/ecosystem-rankings@main/viewer/element.js"></script>
```

Pin the Action and viewer URL to a release or commit for production.

## How it works

```text
ecosystems.yml → Collector → Rankings + History JSON → Web Component
                     ↑
               GitHub Actions
```

**Early preview:** install from GitHub, not npm. Rankings depend on discovery coverage and available history; missing history does not mean zero growth.

## YAML configuration

```yaml
viewer:
  default_period: 7
periods: [7, 30, 0] # 0 = all-time; positive numbers = days
ecosystems:
  - id: terminal-file-managers
    name: Terminal File Managers
    source: github
    topic: terminal-file-manager
    limit: 30
    repositories:
      - sxyazi/yazi
      - ranger/ranger
```

The collector writes `periods` and `defaultPeriod` into `rankings.json`; the Viewer requires no separate period attribute. Custom periods require historical snapshots of at least that age. History retention scales to the longest configured period (plus five days). JSON input remains supported via `--config` for backward compatibility.

### Chrome Web Store snapshots

```yaml
ecosystems:
  - id: chrome-workflow
    name: Chrome Workflow & Planning
    source: chrome-web-store
    category_url: https://chromewebstore.google.com/category/extensions/productivity/workflow
```

Supply either `category_url` or a `searches` list of up to twenty terms. With searches, the adapter merges extension cards from the initial results page of each term and deduplicates by store ID. When the listing limit is reached, the adapter samples search pages in round-robin order instead of exhausting the earliest search terms first. From this repository, you can run the [Chrome extension discovery example](templates/chrome-extensions.yml) without overwriting existing rankings. It covers bookmarks, tabs, keyboard navigation, privacy, passwords, development, translation, reading, page capture, and media playback:

```sh
node bin/cli.js collect --config templates/chrome-extensions.yml --output data/chrome-rankings.json --history data/chrome-history.json
```

The adapter ranks only the cards it discovers, not every extension on the store. The optional `limit` defaults to 50 and accepts 1–100. The JSON reports discovery, attempt, and ranking coverage. Displayed counts stay as strings (for example, `300K`) and equal displayed values share a rank. Missing counts have neither a value nor a rank. If a discovery page is unavailable or no counts can be read, the collector does not replace the previous output.

This source is **snapshot-only**: it does not write history or growth deltas. The bundled viewer displays this source by its reported user-count ranks, without growth controls. Optional verified GitHub metadata can be supplied as `item.github` (`id` and `stars`); it never changes the user-count ranking.

## Optional community discussions

Run `npx ecosystem-rankings community --limit 10` after collecting rankings.
The command reads `data/rankings.json` and writes `data/community.json`.
Use `--rankings` and `--output` to override paths. It searches Hacker News
for direct GitHub repository links among the top N projects per category,
deduplicates repositories, and retains prior entries on request failures.
Results are a limited sample of discussions, not sentiment or total mentions.
Schedule separately from ranking collection. To display results, add
`community-src="/data/community.json"` to the web component.
No community data is required for the standard viewer.

## Development

Run `npm test` to execute the test suite.

## Documentation

[Full setup and configuration guide](docs/manual.md) — ranking semantics, discovery rules, YAML examples, deployment, and limitations.

MIT License.
