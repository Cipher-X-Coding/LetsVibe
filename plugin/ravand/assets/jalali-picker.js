/* Jalali date picker for the settings screen. The hidden input keeps the Gregorian Y-m-d value. */
(function () {
  'use strict';

  var DAY = 86400000;
  var MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
  // The browser's own Persian calendar does the conversion.
  var format = new Intl.DateTimeFormat('en-US-u-ca-persian', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });

  // Days are timestamps at 12:00 UTC.
  function parts(time) {
    var result = {};
    format.formatToParts(time).forEach(function (p) {
      if (p.type === 'year' || p.type === 'month' || p.type === 'day') result[p.type] = parseInt(p.value, 10);
    });
    return result;
  }
  function monthStart(time) { return time - (parts(time).day - 1) * DAY; }
  function nextMonth(start) { return monthStart(start + 31 * DAY); }
  function previousMonth(start) { return monthStart(start - DAY); }
  function monthLength(start) { return Math.round((nextMonth(start) - start) / DAY); }
  function findMonth(year, month, near) {
    var now = parts(near);
    var time = monthStart(near);
    var steps = (year - now.year) * 12 + (month - now.month);
    for (; steps > 0; steps--) time = nextMonth(time);
    for (; steps < 0; steps++) time = previousMonth(time);
    return time;
  }
  function iso(time) { return new Date(time).toISOString().slice(0, 10); }
  function digits(n) { return String(n).replace(/\d/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }); }
  function label(time) {
    var p = parts(time);
    return digits(p.day) + ' ' + MONTHS[p.month - 1] + ' ' + digits(p.year);
  }

  globalThis.RavandJalali = { parts: parts, monthStart: monthStart, nextMonth: nextMonth, previousMonth: previousMonth, monthLength: monthLength, findMonth: findMonth, iso: iso, label: label };
  if (typeof document === 'undefined') return;

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
  }

  function attach(root) {
    var input = root.querySelector('input[type=hidden]');
    var toggle = root.querySelector('button');
    var range = root.closest('form').querySelector('select[name=range]');
    var d = new Date();
    var today = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12);
    var shown = monthStart(today);
    var popup = element('div', 'ravand-calendar');
    popup.hidden = true;
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', 'انتخاب تاریخ');
    root.appendChild(popup);

    function close() {
      popup.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    }

    // Picking a month takes the place of the days: a year to step through and its twelve months.
    var picking = false;

    function arrow(name, sign, disabled, go) {
      var node = element('button', 'rv-button', sign);
      node.setAttribute('aria-label', name);
      node.disabled = disabled;
      node.addEventListener('click', function () { shown = go(); draw(); });
      return node;
    }

    function draw() {
      var current = parts(shown);
      var thisYear = parts(today).year;
      popup.textContent = '';

      var head = element('div', 'ravand-head');
      var title = element('button', 'rv-button ravand-title', picking ? digits(current.year) : MONTHS[current.month - 1] + ' ' + digits(current.year));
      title.setAttribute('aria-expanded', String(picking));
      title.addEventListener('click', function () { picking = !picking; draw(); });
      var year = function (y) { return function () { return findMonth(y, current.month, shown); }; };
      head.appendChild(picking
        ? arrow('سال قبل', '‹', current.year <= 1390, year(current.year - 1))
        : arrow('ماه قبل', '‹', false, function () { return previousMonth(shown); }));
      head.appendChild(title);
      head.appendChild(picking
        ? arrow('سال بعد', '›', current.year >= thisYear, year(current.year + 1))
        : arrow('ماه بعد', '›', nextMonth(shown) > today, function () { return nextMonth(shown); }));
      popup.appendChild(head);

      if (picking) {
        var months = element('div', 'ravand-months');
        MONTHS.forEach(function (name, i) {
          var month = element('button', 'ravand-month', name);
          month.setAttribute('aria-pressed', String(i + 1 === current.month));
          month.addEventListener('click', function () { shown = findMonth(current.year, i + 1, shown); picking = false; draw(); });
          months.appendChild(month);
        });
        popup.appendChild(months);
        return;
      }

      var grid = element('div', 'ravand-grid');
      ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'].forEach(function (name) { grid.appendChild(element('span', '', name)); });
      // Weeks start on Saturday.
      for (var blank = (new Date(shown).getUTCDay() + 1) % 7; blank > 0; blank--) grid.appendChild(element('span'));
      var length = monthLength(shown);
      for (var i = 0; i < length; i++) {
        (function (time, number) {
          var day = element('button', 'ravand-day', digits(number));
          day.dataset.date = iso(time);
          day.disabled = time > today;
          if (iso(time) === input.value) day.setAttribute('aria-pressed', 'true');
          day.addEventListener('click', function () {
            input.value = iso(time);
            toggle.textContent = label(time);
            range.value = 'custom';
            close();
            toggle.focus();
          });
          grid.appendChild(day);
        })(shown + i * DAY, i + 1);
      }
      popup.appendChild(grid);
    }

    toggle.addEventListener('click', function () {
      if (!popup.hidden) return close();
      picking = false;
      draw();
      popup.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
    });
    root.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { close(); toggle.focus(); }
    });
    document.addEventListener('click', function (event) {
      // composedPath still holds nodes that a redraw has just removed.
      if (event.composedPath().indexOf(root) === -1) close();
    });
  }

  document.querySelectorAll('.ravand-date').forEach(attach);
})();
