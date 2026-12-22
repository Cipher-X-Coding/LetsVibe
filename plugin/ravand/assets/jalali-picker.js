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

    function select(className, name, options, value, onChange) {
      var node = element('select', className);
      node.setAttribute('aria-label', name);
      options.forEach(function (o) {
        var option = element('option', '', o[1]);
        option.value = o[0];
        node.appendChild(option);
      });
      node.value = value;
      node.addEventListener('change', function () { onChange(Number(node.value)); });
      return node;
    }

    function draw() {
      var current = parts(shown);
      var thisYear = parts(today).year;
      popup.textContent = '';

      var head = element('div', 'ravand-head');
      var previous = element('button', 'button ravand-previous', '‹');
      previous.setAttribute('aria-label', 'ماه قبل');
      previous.addEventListener('click', function () { shown = previousMonth(shown); draw(); });
      var next = element('button', 'button ravand-next', '›');
      next.setAttribute('aria-label', 'ماه بعد');
      next.disabled = nextMonth(shown) > today;
      next.addEventListener('click', function () { shown = nextMonth(shown); draw(); });
      var years = [];
      for (var y = thisYear; y >= Math.min(1390, current.year); y--) years.push([y, digits(y)]);
      head.appendChild(previous);
      head.appendChild(select('ravand-month', 'ماه', MONTHS.map(function (m, i) { return [i + 1, m]; }), current.month, function (month) {
        shown = findMonth(current.year, month, shown);
        draw();
      }));
      head.appendChild(select('ravand-year', 'سال', years, current.year, function (year) {
        shown = findMonth(year, current.month, shown);
        draw();
      }));
      head.appendChild(next);
      popup.appendChild(head);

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
