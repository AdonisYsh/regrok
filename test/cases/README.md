# Test cases

All logs here are made up. `npm run score` runs the engine on them.

- `broken.dev.txt`, `logs.dev.txt`: used while building. Tune on these.
- `broken.holdout.txt`, `logs.holdout.txt`: held back. Don't tune on them or
  read their misses. `npm run score` prints only their totals.

- `broken.forum.txt`: mistakes from questions on discuss.elastic.co (the number
  is the topic), with made-up log lines. Fine to tune on.
- `formats.txt`: real log formats as templates, for `npm run stress`, which makes
  hundreds of lines from each. `formats.holdout.txt` is held back.

## Broken patterns

Blocks separated by a blank line. Nothing is escaped.

    id: short-name
    kind: name | escape | spacing | optional | order | type | text
    target: logstash (default) or elasticsearch
    broken: the pattern as someone wrote it
    fixed: the right pattern
    line: a log line, given to the fixer (repeat for more)
    more: a log line the fixer does not see, used to judge its answer

## Logs

    == format-name
    > the log line
    field_name: the exact text of that field

Mark what a person would pick out. `read.js` leaves out cases that contradict
themselves, such as a marked value that isn't in its line.
