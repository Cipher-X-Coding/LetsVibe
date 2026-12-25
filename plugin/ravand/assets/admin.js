/* Dropdowns and confirmation for the settings screen. Without scripts the plain fields still work. */
(function () {
  'use strict';
  var page = document.querySelector('.ravand');
  if (!page) return;

  var themeButton = page.querySelector('[data-ravand-theme]');
  function applyTheme(theme) {
    page.setAttribute('data-theme', theme);
    if (!themeButton) return;
    var dark = theme === 'dark';
    themeButton.textContent = dark ? 'پوستهٔ روشن' : 'پوستهٔ تیره';
    themeButton.setAttribute('aria-pressed', String(dark));
    themeButton.setAttribute('title', dark ? 'پوستهٔ روشن' : 'پوستهٔ تیره');
  }
  var savedTheme = null;
  try { savedTheme = localStorage.getItem('ravand-theme'); } catch (e) { /* storage can be blocked */ }
  applyTheme(savedTheme === 'dark' || savedTheme === 'light' ? savedTheme
    : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  if (themeButton) themeButton.addEventListener('click', function () {
    var next = page.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem('ravand-theme', next); } catch (e) { /* as above */ }
  });

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
  }

  // The native select stays in the form; only its looks are replaced.
  page.querySelectorAll('select').forEach(function (select) {
    var wrap = element('span', 'rv-select');
    var trigger = element('button', 'rv-trigger');
    var label = element('span');
    var panel = element('div', 'rv-panel');
    var options = Array.prototype.map.call(select.options, function (o) {
      var option = element('button', 'rv-option', o.text);
      option.setAttribute('role', 'option');
      option.addEventListener('click', function () {
        select.value = o.value;
        select.dispatchEvent(new Event('change'));
        close();
        trigger.focus();
      });
      panel.appendChild(option);
      return option;
    });
    function sync() {
      var name = select.options[select.selectedIndex].text;
      label.textContent = name;
      trigger.setAttribute('aria-label', select.getAttribute('aria-label') + ': ' + name);
      options.forEach(function (o, i) { o.setAttribute('aria-selected', String(i === select.selectedIndex)); });
    }
    function close() {
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    }
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.appendChild(label);
    trigger.appendChild(element('i', 'rv-chevron'));
    panel.setAttribute('role', 'listbox');
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);
    wrap.appendChild(trigger);
    wrap.appendChild(panel);
    close();
    sync();
    select.addEventListener('change', sync);
    trigger.addEventListener('click', function () {
      if (!panel.hidden) return close();
      panel.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      options[select.selectedIndex].focus();
    });
    wrap.addEventListener('keydown', function (event) {
      if (panel.hidden) return;
      if (event.key === 'Escape') { close(); trigger.focus(); return; }
      var step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      options[(options.indexOf(document.activeElement) + step + options.length) % options.length].focus();
    });
    document.addEventListener('click', function (event) {
      if (!wrap.contains(event.target)) close();
    });
  });

  // The date is only asked for when it is needed.
  page.querySelectorAll('select[name=range]').forEach(function (range) {
    var date = range.closest('form').querySelector('.ravand-date');
    function show() { date.hidden = range.value !== 'custom'; }
    range.addEventListener('change', show);
    show();
  });

  page.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      var dialog = element('dialog', 'rv-dialog');
      if (!dialog.showModal) return;
      event.preventDefault();
      var row = element('div', 'rv-row');
      var yes = element('button', 'rv-button rv-destructive', form.dataset.yes);
      var no = element('button', 'rv-button', 'انصراف');
      yes.addEventListener('click', function () { dialog.close(); form.submit(); });
      no.addEventListener('click', function () { dialog.close(); });
      dialog.addEventListener('close', function () { dialog.remove(); });
      dialog.appendChild(element('p', '', form.dataset.confirm));
      row.appendChild(yes);
      row.appendChild(no);
      dialog.appendChild(row);
      // Inside the page, so that it takes the page's colours and font.
      page.appendChild(dialog);
      dialog.showModal();
    });
  });

  // A second click while the server works would only repeat the request.
  page.querySelectorAll('form').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      if (event.defaultPrevented) return;
      var button = form.querySelector('[type=submit]');
      if (button) button.classList.add('rv-busy');
    });
  });
})();
