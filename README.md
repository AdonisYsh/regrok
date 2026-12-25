# regrok

Paste log lines, a grok pattern, or both: https://adonisysh.github.io/regrok/

- **Log lines:** regrok finds the fields, writes the pattern and tests it on every line.
- **A pattern and log lines:** it shows where the pattern stops, and the best fix with the number of lines it matches before and after.
- **A pattern:** it says in plain words what each piece does.

Click a field in a log line to rename it, change its type or leave it out. When it looks right, export a Logstash filter, an Elasticsearch ingest pipeline, a Dissect version if the format is simple enough, or test cases.

Everything runs in the browser. There is no server, no account and no AI. Pasted text is not stored, and the page's security policy makes the browser block any request to another site.

## How well it works

Measured with `npm run stress` on 20 log formats that were held back while building. The log lines are made up from real formats.

| | Result |
| --- | --- |
| Right fix is the first suggestion (232 patterns broken on purpose) | 92% |
| Right fix is in the first three | 95% |
| Fields found on new lines, after learning from 12 | 92% |
| New lines matched | 100% |

It is weakest when a field was left out of the pattern. When no good fix is found it says so, and doesn't offer a pattern that accepts anything.

## Run it

You need [Node.js](https://nodejs.org), only to serve the files:

```sh
npm start
```

Then open http://localhost:8000. There is nothing to install or build, and any static web host works too. After the first visit it also works offline.

## Test it

| Command | What it does |
| --- | --- |
| `npm test` | Tests the engine and the list of offline files. |
| `npm run test:browser` | Tests the page in a real Firefox. `FIREFOX` can hold its path. |
| `npm run test:docker` | Runs every export in real Logstash and Elasticsearch and compares the fields. |
| `npm run score` | Measures fixes and field detection on the sample cases in [test/cases](test/cases). |
| `npm run stress` | Makes thousands of log lines in 54 real formats, learns from 12 of each and tries the rest. Then breaks the patterns 16 ways and repairs them. |

## Change it

- [engine/](engine) finds, fixes, explains and exports patterns. It never touches the page, so it also runs in Node.
- [ui/](ui) is the page: plain JavaScript, no framework.
- [worker.js](worker.js) runs the engine in a separate thread, so a pattern that never finishes can be stopped.
- [vendor/](vendor) has the Oniguruma regex engine and Elastic's pattern library.

After changing a file the page uses, run `npm run version`. It updates the version in [sw.js](sw.js), so people get the new files. `npm test` fails if you forget.

## Limits

- It reads up to 5,000 log lines at a time.
- It can't know what a value means when nothing in the line says so. Those fields get a placeholder name, and the page tells you which.
- Text that varies freely is kept as one field, usually `message`.

## Licence

MIT, see [LICENSE](LICENSE). Code and patterns by others are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
