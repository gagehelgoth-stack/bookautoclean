// Shared helpers for the account and dashboard pages.
window.BAC = (function () {
    var BASE = (window.BAC_API_BASE || '').replace(/\/$/, '');
    var KEY = 'bac_token';

    function getToken() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
    function setToken(t) { try { localStorage.setItem(KEY, t); } catch (e) { /* private mode */ } }
    function logout() { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } location.href = 'login.html'; }

    // Calls the API. Resolves with the parsed JSON, rejects with an Error whose message is safe to show.
    function api(path, opts) {
        opts = opts || {};
        if (!BASE) return Promise.reject(new Error('The Book Auto Clean server is not connected yet.'));
        var headers = {};
        var t = getToken();
        if (t) headers.Authorization = 'Bearer ' + t;
        var body;
        if (opts.raw) { body = opts.raw; headers['Content-Type'] = opts.contentType; }
        else if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }
        return fetch(BASE + path, { method: opts.method || 'GET', headers: headers, body: body })
            .then(function (res) {
                if (opts.text) return res.text().then(function (txt) { if (!res.ok) throw new Error(txt || 'Request failed'); return txt; });
                return res.json().catch(function () { return {}; }).then(function (json) {
                    if (res.status === 401 && t) { logout(); }
                    if (!res.ok || json.success === false) throw new Error(json.error || 'Something went wrong. Please try again.');
                    return json;
                });
            }, function () { throw new Error('Could not reach the server. Check your connection and try again.'); });
    }

    // Builds an element. Text is always set as text, never as HTML.
    function el(tag, attrs) {
        var node = document.createElement(tag);
        Object.keys(attrs || {}).forEach(function (k) {
            var v = attrs[k];
            if (k.slice(0, 5) === 'aria-') { node.setAttribute(k, String(v)); return; }
            if (v === undefined || v === null || v === false) return;
            if (k === 'class') node.className = v;
            else if (k === 'text') node.textContent = v;
            else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
            else if (k === 'value') node.value = v;
            else node.setAttribute(k, v === true ? '' : v);
        });
        for (var i = 2; i < arguments.length; i++) {
            var c = arguments[i];
            if (c === null || c === undefined || c === false) continue;
            node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
        }
        return node;
    }

    return { BASE: BASE, api: api, el: el, getToken: getToken, setToken: setToken, logout: logout };
})();
