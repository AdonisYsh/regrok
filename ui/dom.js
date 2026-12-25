/*
 * dom.js: small helpers for building the page. Text always goes in as text,
 * never as HTML, because logs and patterns can contain anything.
 */
(function (UI) {
  'use strict';

  // el('button', { class: 'main', onclick: fn }, 'Save', otherNode)
  UI.el = function (tag, props) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) return;
      if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') node[k] = v;
      else node.setAttribute(k, v === true ? '' : v);
    });
    UI.add(node, Array.prototype.slice.call(arguments, 2));
    return node;
  };
  UI.add = function (node, children) {
    children.forEach(function (c) {
      if (Array.isArray(c)) UI.add(node, c);
      else if (c !== null && c !== undefined && c !== false) node.append(c);
    });
    return node;
  };

  UI.say = function (text) {
    var s = document.getElementById('status');
    s.textContent = '';
    setTimeout(function () { s.textContent = text; }, 30);
  };

  UI.count = function (n, one, many) { return n.toLocaleString('en') + ' ' + (n === 1 ? one : many || one + 's'); };

  // Turns `code` in engine sentences into <code>.
  UI.prose = function (text) {
    return text.split(/`([^`]*)`/).map(function (t, i) { return i % 2 ? UI.el('code', null, t) : t; });
  };

  UI.copyButton = function (label, get) {
    var b = UI.el('button', { type: 'button', class: 'plain', onclick: function () {
      navigator.clipboard.writeText(get()).then(function () { done('Copied'); }, function () { done('Select the text and copy it'); });
    } }, label);
    function done(text) {
      b.textContent = text;
      UI.say(text);
      setTimeout(function () { b.textContent = label; }, 1800);
    }
    return b;
  };

  UI.download = function (name, text) {
    var url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    var a = UI.el('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  };

  // Settings only. Pasted text is never stored.
  UI.store = {
    get: function (key, fallback) { try { return JSON.parse(localStorage.getItem('regrok2.' + key)) || fallback; } catch (e) { return fallback; } },
    set: function (key, value) { try { localStorage.setItem('regrok2.' + key, JSON.stringify(value)); } catch (e) { /* private window: settings last until it closes */ } }
  };
})(globalThis.UI = globalThis.UI || {});
