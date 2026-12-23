# Libretto · Sanity savings audit

Inspect one extracted Sanity dataset and compare annual costs using your own assumptions. The command runs offline. It has no dependencies, makes no network requests and writes no files. The report contains aggregate counts and the costs you supplied. It omits record IDs, field names, document values and file paths.

[Guide and runnable example](https://docs.librettocms.com/developers/libretto-sanity-savings-audit) · [Guida ed esempio in italiano](https://docs.librettocms.com/it/developers/libretto-sanity-savings-audit)

## Try it

Use Node.js 22.13 or newer. Download and unpack the [release](https://github.com/InnestiDigital/libretto-sanity-savings-audit/releases) or clone the repository. Open a terminal in the extracted folder. No install step is needed.

```sh
node cli.mjs example.ndjson
node cli.mjs example.ndjson --interactive
node cli.mjs example.ndjson --seats 3 --domains 1 --billing annual --usd-per-eur 1.10
```

The example has six records, including one image asset. Of the five content rows, two are published, two are drafts and one is a release version. One draft has a published counterpart. The three distinct documents occupy five rows.

In this **illustrative** price comparison, three paid seats at USD 15 per month cost USD 540 per year. A Libretto Client Production annual subscription costs EUR 390. At the example rate of 1.10 USD per EUR, the annual estimate is USD 429, a difference of **USD 111 per year**. A lower current bill may produce an increase. No exchange rate is fetched.

## Use your own export

Extract one dataset's `data.ndjson` first. Do not pass an archive, the assets directory or a collection of datasets. Keep client files outside your repository. Check that the exporter had access to every document of interest, including drafts. An export that omits drafts cannot establish that none exist.

```sh
node cli.mjs /path/to/data.ndjson --interactive
node cli.mjs - --json < /path/to/data.ndjson
node cli.mjs /path/to/data.ndjson --monthly-usd 72.50 --domains 1 --usd-per-eur 1.10 --json
```

Use a terminal and a file for the guided comparison. Press Control-C to cancel. In a script, omit all pricing flags to request inventory alone. JSON goes to standard output. Errors go to standard error. Exit codes are 0 for success, 1 for unreadable or invalid data, and 2 for invalid arguments and 130 for an interrupted prompt. Invalid answers can be corrected without reading the export again. Costs and exchange rates may appear in shell history when passed as arguments.

## Reading the counts

- **Copies** are grouped by their base document ID. A published row, `drafts.<id>` and any `versions.<release>.<id>` rows form one group. Dots within the base ID are preserved. Two releases alone can also form a group. Extra copies equal content rows minus distinct groups. Drafts per 100 published is undefined if no published rows exist. Raw row byte counts exclude line endings and the initial UTF-8 byte order mark.
- **Excluded rows** are reported separately from content. Asset types are `sanity.imageAsset`, `sanity.fileAsset` and `sanity.videoAsset`. Internal rows include `sanity.tree`, `sanity.directory`, `sanity.symlink`, `sanity.assist.task.status` and records with a type or base ID beginning with `system.`. Other plugin records are included. See [Sanity’s document counting guidance](https://www.sanity.io/answers/why-do-i-still-hit-the-document-limit-after-my-count-drops-below-the-quota).
- **Attribute estimates** span every row in the file, including assets. Each path and JSON type counts once. Arrays contribute the array and each observed element type at a shared array step. Objects count at their path. Null is a distinct type. Empty containers count once. Literal keys, nested keys and distinct locale keys stay distinct. The second count omits paths with any key starting with an underscore. The [vendor’s indexing rules](https://www.sanity.io/docs/apis-and-sdks/attribute-limit) and project dashboard remain authoritative.

Document counts never add fees to this estimate. A draft can be valuable editorial work. Use these numbers to plan a review before a move.

## Comparing annual costs

Supply one of the following sources and both workspace inputs. Use plain decimal numbers without grouping or currency symbols.

| Source | Required input | Optional inputs |
| --- | --- | --- |
| Your current bill | `--monthly-usd` including hosting, even 0 | Use a representative monthly average including any negotiated prices. |
| One Sanity Growth project | `--seats` from 1 to 50 paid seats | `--datasets` from 1 to 4, default 2. `--credits`, `--bandwidth-gb` and `--hosting-usd` each default to 0 per month. |

The modeled monthly total includes USD 15 for each paid seat, USD 999 per dataset beyond two, USD 0.05 per AI credit beyond 1,000, USD 0.30 per GB beyond 100, and any hosting entered. Allocate shared organization credits carefully. For multiple projects, different allowances or a free plan, use the actual bill. Check [Sanity pricing](https://www.sanity.io/pricing) and [AI credits](https://www.sanity.io/docs/platform-management/how-ai-credits-work) for current terms.

| Workspace input | Meaning |
| --- | --- |
| `--domains` | Required. 0 selects Sandbox, 1 Client Production, 2–55 Studio Roster Pack. Check that the selected plan fits the project. |
| `--usd-per-eur` | Required. Positive USD for one euro, up to six decimal places. |
| `--billing` | `monthly` by default, or `annual` for the annual subscription. |
| `--ai-eur` | Optional monthly AI service in EUR, default 0. |

[Libretto](https://librettocms.com/) rates in this version use EUR 0 for Sandbox, EUR 39 monthly or 390 annually for Client Production and EUR 149 monthly or 1,520 annually for Studio Roster Pack. Each domain beyond the first five on Roster adds EUR 24 monthly or 245 annually. All pricing assumptions were checked on 21 December 2026. Recheck rates before making a decision.

The calculation uses integer cents and converts the full EUR year once, rounding half a cent up. The signed `savingsAnnualUsd` is the annual current spend minus the converted Libretto total. Negative means a cost increase. Monthly amounts are multiplied by 12. The comparison omits any unentered costs, taxes, development time, migration work and changes in usage. Check feature availability separately.

## Input limits and checks

Use a complete, uncompressed [NDJSON export](https://www.sanity.io/docs/http-reference/export) in UTF-8. Blank lines, CRLF and a final line without a newline are supported. Each data line must contain one object with a valid `_id` and nonempty `_type`. A malformed line, duplicate ID, error envelope or pagination cursor stops the report. JSON objects follow Node's parsing rule for repeated property names, keeping the final value. A cleanly truncated file can still look valid. Check the original export for completeness.

The parser streams the file and keeps IDs and distinct path/type pairs in memory. The limits are 8 MiB per row, 100 levels, one million records, 250,000 attribute pairs, and 48 MiB each of encoded IDs and distinct paths. Enter whole credits and GB. Monetary amounts have up to two decimals. Amounts, usage quantities and exchange rates are capped at one million per input.

To run the tests, clone the source repository and run the following command from its root.

```sh
node --test *.test.mjs
```

Published by Innesti Digital under the [MIT license](LICENSE). Sanity is a separate product. Confirm final charges with the provider.
