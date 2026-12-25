/*
 * pick.js: which pattern a person would choose for a value.
 *
 * Many grok patterns accept the same text: 12.5 is matched by NUMBER, but also
 * by SECOND, HOSTNAME and NOTSPACE. "Narrowest wins" picks SECOND, which breaks
 * at 61. So the order here is by what the value most likely is, and the field's
 * name breaks ties. Used by the fixer and by field detection.
 */
(function (R) {
  'use strict';

  var MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
  var IP4 = '(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';
  var IP6 = '(?=(?:[0-9A-Fa-f]*:){6}|[0-9A-Fa-f:]*::)[0-9A-Fa-f]{0,4}(?::[0-9A-Fa-f]{0,4}){2,7}(?:' + IP4 + ')?(?:%\\w+)?';

  // cost: lower is more likely when the pattern accepts the value.
  // js: a quick test used by detection. The final pattern is always run for real.
  var LIST = [
    { name: 'TIMESTAMP_ISO8601', cost: 8, js: '\\d{4}-\\d\\d-\\d\\d[T ]\\d\\d:?\\d\\d(?::?\\d\\d(?:[.,]\\d+)?)?(?: ?(?:Z|[+-]\\d\\d:?\\d\\d))?', plain: 'a date and time like 2026-03-04T05:06:07Z' },
    { name: 'HTTPDATE', cost: 8, js: '\\d\\d/' + MONTH + '/\\d{4}:\\d\\d:\\d\\d:\\d\\d [+-]\\d{4}', plain: 'a web server date like 10/Oct/2026:13:55:36 +0530' },
    { name: 'SYSLOGTIMESTAMP', cost: 8, js: MONTH + ' +\\d{1,2} \\d\\d:\\d\\d:\\d\\d(?:\\.\\d+)?', plain: 'a syslog date like Mar  4 05:06:07' },
    { name: 'DATESTAMP_RFC2822', cost: 9, plain: 'an email date' },
    { name: 'DATESTAMP_OTHER', cost: 9, plain: 'a date like Wed Mar 04 05:06:07 UTC 2026' },
    { name: 'HTTPDERROR_DATE', cost: 9, plain: 'an Apache error log date' },
    { name: 'DATESTAMP', cost: 10, plain: 'a day and time like 04/03/2026 05:06:07' },
    { name: 'UUID', cost: 8, js: '[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}', plain: 'a UUID' },
    { name: 'MAC', cost: 9, js: '(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}', plain: 'a network card address (MAC)' },
    { name: 'IP', cost: 9, js: '(?:' + IP4 + '|' + IP6 + ')', plain: 'an IP address' },
    { name: 'IPV4', cost: 13, plain: 'an IPv4 address' },
    { name: 'IPV6', cost: 13, plain: 'an IPv6 address' },
    { name: 'LOGLEVEL', cost: 10, js: '(?:[Tt]race|TRACE|[Dd]ebug|DEBUG|[Nn]otice|NOTICE|[Ii]nfo(?:rmation)?|INFO(?:RMATION)?|[Ww]arn(?:ing)?|WARN(?:ING)?|[Ee]rr(?:or)?|ERR(?:OR)?|[Cc]rit(?:ical)?|CRIT(?:ICAL)?|[Ff]atal|FATAL|[Ss]evere|SEVERE|EMERG(?:ENCY)?|[Ee]merg(?:ency)?|[Aa]lert|ALERT)', plain: 'a log level such as INFO or ERROR' },
    { name: 'INT', cost: 11, js: '[+-]?\\d+', plain: 'a whole number' },
    { name: 'NUMBER', cost: 12, js: '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)', plain: 'a number, with or without decimals' },
    { name: 'DATE_EU', cost: 13, plain: 'a date like 31/12/2026' },
    { name: 'DATE_US', cost: 13, plain: 'a date like 12/31/2026' },
    { name: 'TIME', cost: 13, js: '\\d\\d:\\d\\d:\\d\\d(?:[.,]\\d+)?', plain: 'a time like 05:06:07' },
    { name: 'URI', cost: 12, js: '[A-Za-z][A-Za-z0-9+.-]*://[^\\s"<>]+', plain: 'a full web address' },
    { name: 'EMAILADDRESS', cost: 14, js: '[A-Za-z][\\w.+-]*@[A-Za-z0-9][\\w.-]*', plain: 'an email address' },
    { name: 'URIPATH', cost: 17, js: '(?:/[A-Za-z0-9$.+!*\'(){},~:;=@#%&_-]*)+', plain: 'a web path without ?query' },
    { name: 'URIPATHPARAM', cost: 16.5, js: '(?:/[A-Za-z0-9$.+!*\'(){},~:;=@#%&_-]*)+(?:\\?[^\\s"]*)?', plain: 'a web path, with ?query if there is one' },
    { name: 'UNIXPATH', cost: 20, js: '(?:/[\\w%!$@:.,+~-]*)+', plain: 'a file path' },
    { name: 'PATH', cost: 21, js: '(?:/[^\\s"]*|[A-Za-z]:\\\\[^\\s"]*)', plain: 'a file path' },
    { name: 'WINPATH', cost: 21, plain: 'a Windows file path' },
    { name: 'HOSTPORT', cost: 19, plain: 'a host and port like web-01:8080' },
    { name: 'WORD', cost: 22, js: '\\w+', plain: 'one word: letters, digits and _' },
    { name: 'HOSTNAME', cost: 26, js: '[0-9A-Za-z][0-9A-Za-z-]{0,62}(?:\\.[0-9A-Za-z][0-9A-Za-z-]{0,62})*', plain: 'a host name' },
    { name: 'IPORHOST', cost: 28, plain: 'an IP address or a host name' },
    { name: 'JAVACLASS', cost: 27, js: '(?:[A-Za-z$_][\\w$]*\\.)+[A-Za-z$_][\\w$]*', plain: 'a Java class name' },
    { name: 'USER', cost: 32, js: '[\\w.-]+', plain: 'a user name: letters, digits, dot, dash and _' },
    { name: 'QUOTEDSTRING', cost: 30, plain: 'text in quotes, quotes included' },
    { name: 'NOTSPACE', cost: 40, js: '\\S+', plain: 'anything up to the next space' },
    { name: 'DATA', cost: 90, plain: 'anything, as little as possible' },
    { name: 'GREEDYDATA', cost: 95, plain: 'everything that is left' }
  ];
  var BY_NAME = {};
  LIST.forEach(function (p) {
    BY_NAME[p.name] = p;
    if (p.js) p.re = new RegExp('^(?:' + p.js + ')$');
  });

  // Rarely chosen by hand. They often match by accident (SECOND, URIPROTO).
  var RARE = 70;

  // Other names for the same thing, so advice always uses the common one.
  var ALIAS = {
    BASE10NUM: 'NUMBER', USERNAME: 'USER', SYSLOGHOST: 'IPORHOST', QS: 'QUOTEDSTRING',
    ISO8601_SECOND: 'SECOND', CLIENTIP: 'IPORHOST'
  };

  var HINTS = [
    [/host|server|node|machine|domain|device|backend|^src$|^dst$/, { HOSTNAME: 12, IPORHOST: 10, IP: 2 }],
    [/user|login|account|owner|^auth$|ident/, { USER: 16, EMAILADDRESS: 2 }],
    [/file|dir|folder|script|binary|mount|disk|volume/, { UNIXPATH: 10, PATH: 9 }],
    [/url|uri|path|request|route|endpoint|page/, { URIPATHPARAM: 4, URIPATH: 4, URI: 2 }],
    [/class|logger/, { JAVACLASS: 14 }],
    [/(?:^|_)(?:id|key|token|ref|name|service|queue|topic|job|task|thread|version|program|app|module|component|state|status|code|tag|session|order|txn|transaction|action|item|type|event|sensor)$/, { NOTSPACE: 16, HOSTNAME: -8, USER: -10 }],
    [/time|date|^ts$|^at$|when|stamp/, { TIMESTAMP_ISO8601: 1, HTTPDATE: 1, SYSLOGTIMESTAMP: 1 }]
  ];

  // Close relatives: what someone who wrote the first name most likely meant.
  var RELATIVE = {
    IP: { IPORHOST: 20, HOSTPORT: 4 }, IPV4: { IP: 2, IPORHOST: 18 },
    INT: { NUMBER: 4 }, POSINT: { INT: 3, NUMBER: 3 }, NONNEGINT: { INT: 3, NUMBER: 3 },
    WORD: { NOTSPACE: 14 }, URIPATH: { URIPATHPARAM: 6 }, HOSTNAME: { IPORHOST: 6 }
  };

  function common(name) { return ALIAS[name] || name; }

  // Cost of choosing `name` for a field. `was` is the pattern being replaced.
  function cost(name, field, was) {
    var p = BY_NAME[name];
    if (!p) return RARE;
    var c = p.cost, f = String(field || '').toLowerCase();
    if (c >= 90) return c; // nothing makes a catch-all a good choice
    HINTS.forEach(function (h) { if (h[1][name] && h[0].test(f)) c -= h[1][name]; });
    if (was && RELATIVE[was] && RELATIVE[was][name]) c -= RELATIVE[was][name];
    return Math.max(1, c);
  }

  // The best pattern that accepts every value, or null when only a catch-all does.
  function forValues(values, field, allowed) {
    var best = null, low = Infinity;
    LIST.forEach(function (p) {
      if (!p.re || (allowed && allowed.indexOf(p.name) < 0)) return;
      var c = cost(p.name, field);
      if (c < low && values.every(function (v) { return p.re.test(v); })) { low = c; best = p.name; }
    });
    return best;
  }

  R.pick = { LIST: LIST, BY_NAME: BY_NAME, cost: cost, common: common, forValues: forValues, catchAll: function (n) { return n === 'DATA' || n === 'GREEDYDATA'; } };
})(globalThis.Regrok = globalThis.Regrok || {});
