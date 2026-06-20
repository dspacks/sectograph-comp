// Sectograph Events - companion watchapp PebbleKit JS
//
// Fetches the same ICS calendar as the watchface and streams today's events
// (with titles + locations) to the app over AppMessage, so the watchapp can show
// a browsable event list. This app has its own settings/storage, so the ICS URL
// is entered here separately from the watchface.
//
// Parsing mirrors the watchface's (today-only RRULE handling); here we also keep
// SUMMARY/LOCATION and build human-readable time labels.

var Clay = require('pebble-clay');

var clayConfig = [
  { type: 'heading', defaultValue: 'Sectograph Events' },
  {
    type: 'text',
    defaultValue: 'Browse today’s calendar events on your watch. Enter the same ICS URL you use for the watchface.'
  },
  {
    type: 'section',
    items: [
      { type: 'heading', defaultValue: 'Calendar' },
      {
        type: 'input',
        messageKey: 'KEY_ICS_URL',
        label: 'ICS Calendar URL',
        attributes: { type: 'url', placeholder: 'https://…/basic.ics' }
      }
    ]
  },
  { type: 'submit', defaultValue: 'Save' }
];

var clay = new Clay(clayConfig);

var ICS_URL_STORE = 'sectograph_companion_ics';

function getStoredIcsUrl() {
  try { return localStorage.getItem(ICS_URL_STORE) || ''; } catch (e) { return ''; }
}

// --- shared ICS / recurrence helpers (mirror of the watchface) -------------

var DAY_CODES = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function sameLocalDay(a, b) {
  return a.getFullYear() === b.getFullYear() &&
         a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function daysBetween(a, b) { return Math.round((startOfDay(b) - startOfDay(a)) / 86400000); }

function valueOf(line) {
  var idx = line.indexOf(':');
  return idx >= 0 ? line.substr(idx + 1).trim() : '';
}

function unescapeText(s) {
  return s.replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
}

function parseICSDate(value) {
  var y = parseInt(value.substr(0, 4), 10);
  var mo = parseInt(value.substr(4, 2), 10) - 1;
  var d = parseInt(value.substr(6, 2), 10);
  if (value.length <= 8) return { date: new Date(y, mo, d), allDay: true };
  var hh = parseInt(value.substr(9, 2), 10);
  var mm = parseInt(value.substr(11, 2), 10);
  var ss = parseInt(value.substr(13, 2), 10) || 0;
  var date = (value.charAt(value.length - 1) === 'Z')
      ? new Date(Date.UTC(y, mo, d, hh, mm, ss))
      : new Date(y, mo, d, hh, mm, ss);
  return { date: date, allDay: false };
}

function parseRRule(str) {
  var rule = {};
  str.split(';').forEach(function (p) { var kv = p.split('='); if (kv.length === 2) rule[kv[0]] = kv[1]; });
  return rule;
}
function isExcluded(today, exdates) {
  for (var i = 0; i < exdates.length; i++) if (sameLocalDay(exdates[i], today)) return true;
  return false;
}
function nthWeekdayOfMonth(year, month, weekday, ordinal) {
  var dim = new Date(year, month + 1, 0).getDate();
  if (ordinal > 0) {
    var first = new Date(year, month, 1).getDay();
    var day = 1 + ((weekday - first + 7) % 7) + (ordinal - 1) * 7;
    return day <= dim ? day : -1;
  }
  var lastDow = new Date(year, month, dim).getDay();
  var dd = dim - ((lastDow - weekday + 7) % 7) + (ordinal + 1) * 7;
  return dd >= 1 ? dd : -1;
}
function occursOn(startDate, rule, today, exdates) {
  if (startOfDay(today) < startOfDay(startDate)) return false;
  if (rule.UNTIL && startOfDay(today) > startOfDay(parseICSDate(rule.UNTIL).date)) return false;
  if (isExcluded(today, exdates)) return false;
  var interval = parseInt(rule.INTERVAL, 10) || 1;
  switch (rule.FREQ) {
    case 'DAILY':
      return daysBetween(startDate, today) % interval === 0;
    case 'WEEKLY': {
      var days = rule.BYDAY
          ? rule.BYDAY.split(',').map(function (c) { return DAY_CODES[c.slice(-2)]; })
          : [startDate.getDay()];
      if (days.indexOf(today.getDay()) < 0) return false;
      return Math.floor(daysBetween(startDate, today) / 7) % interval === 0;
    }
    case 'MONTHLY': {
      var md = (today.getFullYear() - startDate.getFullYear()) * 12 + (today.getMonth() - startDate.getMonth());
      if (md < 0 || md % interval !== 0) return false;
      if (rule.BYMONTHDAY) return rule.BYMONTHDAY.split(',').map(Number).indexOf(today.getDate()) >= 0;
      if (rule.BYDAY) {
        var tok = rule.BYDAY.split(',')[0];
        var wd = DAY_CODES[tok.slice(-2)];
        var ord = parseInt(tok.slice(0, tok.length - 2), 10) || 1;
        return nthWeekdayOfMonth(today.getFullYear(), today.getMonth(), wd, ord) === today.getDate();
      }
      return today.getDate() === startDate.getDate();
    }
    case 'YEARLY': {
      var yd = today.getFullYear() - startDate.getFullYear();
      if (yd < 0 || yd % interval !== 0) return false;
      return today.getMonth() === startDate.getMonth() && today.getDate() === startDate.getDate();
    }
  }
  return false;
}

function minToLabel(m) {
  if (m >= 1440) m = 1439;
  var h = Math.floor(m / 60), mm = m % 60;
  var ap = h < 12 ? 'AM' : 'PM';
  var h12 = h % 12; if (h12 === 0) h12 = 12;
  return h12 + ':' + (mm < 10 ? '0' : '') + mm + ' ' + ap;
}

// One VEVENT -> a display row for today, or null.
function buildDisplay(ev, today) {
  var start = ev.start, end = ev.end;
  if (!start) return null;

  var occurs;
  if (ev.rrule) occurs = occursOn(start.date, ev.rrule, today, ev.exdates);
  else if (start.allDay) {
    var endDate = end ? end.date : new Date(start.date.getTime() + 86400000);
    occurs = (start.date <= today && today < endDate) || sameLocalDay(start.date, today);
  } else occurs = sameLocalDay(start.date, today);
  if (!occurs) return null;

  if (start.allDay) {
    return { sort: -1, title: ev.title || '(untitled)', time: 'All day', loc: ev.loc || '' };
  }
  var sMin = start.date.getHours() * 60 + start.date.getMinutes();
  var eMin;
  if (end) {
    eMin = ev.rrule ? sMin + Math.max(1, Math.round((end.date - start.date) / 60000))
                    : end.date.getHours() * 60 + end.date.getMinutes();
    if (!ev.rrule && (!sameLocalDay(end.date, today) || eMin <= sMin)) eMin = 1440;
  } else {
    eMin = sMin + 60;
  }
  return {
    sort: sMin,
    title: ev.title || '(untitled)',
    time: minToLabel(sMin) + ' – ' + minToLabel(eMin),
    loc: ev.loc || ''
  };
}

function parseICS(text) {
  var unfolded = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  var lines = unfolded.split(/\r\n|\n|\r/);
  var today = new Date();
  var rows = [];
  var ev = null;

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (line.indexOf('BEGIN:VEVENT') === 0) {
      ev = { start: null, end: null, rrule: null, exdates: [], title: '', loc: '' };
    } else if (line.indexOf('END:VEVENT') === 0) {
      if (ev) { var r = buildDisplay(ev, today); if (r) rows.push(r); }
      ev = null;
    } else if (ev) {
      if (line.indexOf('DTSTART') === 0)       ev.start = parseICSDate(valueOf(line));
      else if (line.indexOf('DTEND') === 0)    ev.end = parseICSDate(valueOf(line));
      else if (line.indexOf('RRULE') === 0)    ev.rrule = parseRRule(valueOf(line));
      else if (line.indexOf('SUMMARY') === 0)  ev.title = unescapeText(valueOf(line));
      else if (line.indexOf('LOCATION') === 0) ev.loc = unescapeText(valueOf(line));
      else if (line.indexOf('EXDATE') === 0) {
        valueOf(line).split(',').forEach(function (v) { if (v) ev.exdates.push(parseICSDate(v).date); });
      }
    }
  }
  rows.sort(function (a, b) { return a.sort - b.sort; });
  return rows;
}

// --- send to the watch (sequentially, to avoid outbox-busy) ----------------

function sendOne(rows, i) {
  if (i >= rows.length) return;
  var r = rows[i];
  Pebble.sendAppMessage(
    { KEY_INDEX: i, KEY_TITLE: r.title, KEY_TIME: r.time, KEY_LOC: r.loc },
    function () { sendOne(rows, i + 1); },
    function (e) {
      console.log('Events: send fail ' + i + ' ' + JSON.stringify(e));
      setTimeout(function () { sendOne(rows, i + 1); }, 300);  // skip ahead on error
    }
  );
}

function sendEvents(rows) {
  Pebble.sendAppMessage({ KEY_COUNT: rows.length },
    function () { sendOne(rows, 0); },
    function (e) { console.log('Events: count send fail ' + JSON.stringify(e)); });
}

function sync() {
  var url = getStoredIcsUrl();
  if (!url) { console.log('Events: no ICS URL set'); sendEvents([]); return; }
  var xhr = new XMLHttpRequest();
  xhr.open('GET', url, true);
  xhr.onload = function () {
    if (xhr.status < 200 || xhr.status >= 300) { console.log('Events: HTTP ' + xhr.status); return; }
    try {
      var rows = parseICS(xhr.responseText);
      console.log('Events: ' + rows.length + ' today');
      sendEvents(rows);
    } catch (e) { console.log('Events: parse error ' + e); }
  };
  xhr.onerror = function () { console.log('Events: fetch error'); };
  xhr.send();
}

Pebble.addEventListener('ready', function () { sync(); });

Pebble.addEventListener('webviewclosed', function (e) {
  if (e && e.response) {
    try {
      var raw = clay.getSettings(e.response, false);
      if (raw.KEY_ICS_URL && typeof raw.KEY_ICS_URL.value !== 'undefined') {
        localStorage.setItem(ICS_URL_STORE, raw.KEY_ICS_URL.value);
      }
    } catch (err) { console.log('Events: settings parse error ' + err); }
  }
  sync();
});
