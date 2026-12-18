(function () {
  if (window.__UNIBOX_WIDGET_LOADED__) return;
  window.__UNIBOX_WIDGET_LOADED__ = true;

  var scriptEl =
    document.currentScript ||
    document.querySelector('script[data-unibox-account], script[data-account]');
  var accountId =
    (scriptEl && (scriptEl.getAttribute('data-unibox-account') || scriptEl.getAttribute('data-account'))) ||
    '';
  var fallbackApi = '';
  try {
    if (scriptEl && scriptEl.src) fallbackApi = new URL(scriptEl.src).origin;
  } catch (e) {}
  var apiBase =
    ((scriptEl && (scriptEl.getAttribute('data-unibox-api') || scriptEl.getAttribute('data-api'))) ||
      fallbackApi ||
      window.location.origin).replace(/\/+$/, '');

  if (!accountId) {
    console.warn('[Unibox Widget] Missing data-account attribute.');
    return;
  }

  var memStore = {};
  function lsGet(k) {
    try {
      return window.localStorage.getItem(k);
    } catch (e) {
      return memStore[k] || null;
    }
  }
  function lsSet(k, v) {
    memStore[k] = v;
    try {
      window.localStorage.setItem(k, v);
    } catch (e) {}
  }

  var storageKey = 'unibox_visitor_' + accountId;
  var visitorId = lsGet(storageKey);
  if (!visitorId) {
    visitorId = 'v_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    lsSet(storageKey, visitorId);
  }
  var visitorName = lsGet(storageKey + '_name') || '';
  var visitorEmail = lsGet(storageKey + '_email') || '';

  var host = document.createElement('div');
  host.id = 'unibox-livechat-host';
  document.body.appendChild(host);
  var shadow = host.attachShadow({ mode: 'open' });

  var state = {
    open: false,
    config: {
      displayName: '在线客服',
      welcomeMessage: '您好，有什么可以帮您？',
      accentColor: '#111111',
      position: 'right',
      isWithinBusinessHours: true,
      awayMessage: ''
    },
    messages: [],
    pendingAttachments: [],
    uploading: false,
    sending: false,
    profileSaved: Boolean(visitorName || visitorEmail)
  };

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTime(iso) {
    try {
      var d = new Date(iso);
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    } catch (e) {
      return '';
    }
  }

  function render() {
    var posSide = state.config.position === 'left' ? 'left: 20px;' : 'right: 20px;';
    var accent = state.config.accentColor || '#111111';

    var msgsHtml = '';
    if (state.messages.length === 0) {
      msgsHtml =
        '<div class="ub-welcome">' +
        esc(
          !state.config.isWithinBusinessHours && state.config.awayMessage
            ? state.config.awayMessage
            : state.config.welcomeMessage
        ) +
        '</div>';
    } else {
      msgsHtml = state.messages
        .map(function (m) {
          var isVisitor = m.direction === 'inbound';
          var attHtml = '';
          if (Array.isArray(m.attachments) && m.attachments.length > 0) {
            attHtml = m.attachments
              .map(function (a) {
                if (a.contentType && a.contentType.indexOf('image/') === 0 && a.url) {
                  return (
                    '<a href="' +
                    esc(a.url) +
                    '" target="_blank" rel="noopener"><img class="ub-img" src="' +
                    esc(a.url) +
                    '" alt="' +
                    esc(a.filename) +
                    '"/></a>'
                  );
                }
                if (a.url) {
                  return (
                    '<a class="ub-file" href="' +
                    esc(a.url) +
                    '" target="_blank" rel="noopener">📎 ' +
                    esc(a.filename) +
                    '</a>'
                  );
                }
                return '<div class="ub-file">📎 ' + esc(a.filename) + '</div>';
              })
              .join('');
          }
          return (
            '<div class="ub-row ' +
            (isVisitor ? 'ub-row-me' : 'ub-row-them') +
            '">' +
            '<div class="ub-bubble ' +
            (isVisitor ? 'ub-me' : 'ub-them') +
            '">' +
            '<div>' +
            esc(m.body_text) +
            '</div>' +
            attHtml +
            '<div class="ub-time">' +
            esc(formatTime(m.sent_at)) +
            '</div>' +
            '</div>' +
            '</div>'
          );
        })
        .join('');
    }

    var attChips = state.pendingAttachments
      .map(function (a, i) {
        return (
          '<span class="ub-chip">' +
          esc(a.filename) +
          ' <button type="button" data-rm-att="' +
          i +
          '">×</button></span>'
        );
      })
      .join('');

    shadow.innerHTML =
      '<style>' +
      '*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}' +
      '.ub-btn{position:fixed;bottom:20px;' +
      posSide +
      'z-index:2147483640;width:54px;height:54px;border-radius:9999px;border:none;background:' +
      accent +
      ';color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 8px 24px rgba(17,17,17,0.18);transition:transform .15s;}' +
      '.ub-btn:hover{transform:scale(1.05);}' +
      '.ub-panel{position:fixed;bottom:86px;' +
      posSide +
      'z-index:2147483640;width:360px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 110px);background:#fff;border:1px solid #d3cec6;border-radius:12px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 16px 40px rgba(17,17,17,0.14);}' +
      '.ub-hd{padding:14px 16px;background:' +
      accent +
      ';color:#fff;display:flex;align-items:center;justify-content:space-between;}' +
      '.ub-hd-title{font-size:14.5px;font-weight:600;}' +
      '.ub-hd-sub{font-size:11.5px;opacity:.82;margin-top:2px;}' +
      '.ub-close{background:none;border:none;color:#fff;font-size:20px;cursor:pointer;line-height:1;}' +
      '.ub-prechat{padding:10px 14px;background:#faf9f6;border-bottom:1px solid #e7e3db;display:flex;gap:6px;}' +
      '.ub-prechat input{flex:1;min-width:0;height:30px;padding:0 8px;border:1px solid #d3cec6;border-radius:6px;font-size:12px;background:#fff;color:#111;}' +
      '.ub-body{flex:1;overflow-y:auto;padding:14px;background:#faf9f6;display:flex;flex-direction:column;gap:10px;}' +
      '.ub-welcome{background:#fff;border:1px solid #e7e3db;border-radius:8px;padding:10px 12px;font-size:13px;color:#333;line-height:1.5;}' +
      '.ub-row{display:flex;}' +
      '.ub-row-me{justify-content:flex-end;}' +
      '.ub-row-them{justify-content:flex-start;}' +
      '.ub-bubble{max-width:82%;padding:9px 12px;border-radius:10px;font-size:13px;line-height:1.45;white-space:pre-wrap;word-break:break-word;}' +
      '.ub-me{background:' +
      accent +
      ';color:#fff;}' +
      '.ub-them{background:#fff;color:#111;border:1px solid #e7e3db;}' +
      '.ub-time{font-size:10px;opacity:.6;margin-top:4px;text-align:right;}' +
      '.ub-img{max-width:200px;max-height:160px;border-radius:6px;margin-top:6px;display:block;}' +
      '.ub-file{display:inline-block;margin-top:6px;font-size:12px;color:inherit;text-decoration:underline;}' +
      '.ub-ft{padding:10px 12px;border-top:1px solid #e7e3db;background:#fff;}' +
      '.ub-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;}' +
      '.ub-chip{font-size:11px;padding:2px 8px;border-radius:5px;background:#f1eee9;color:#111;display:inline-flex;align-items:center;gap:4px;}' +
      '.ub-chip button{border:none;background:none;cursor:pointer;font-size:13px;color:#666;}' +
      '.ub-form{display:flex;gap:6px;align-items:center;}' +
      '.ub-input{flex:1;height:36px;padding:0 10px;border:1px solid #d3cec6;border-radius:7px;font-size:13px;color:#111;outline:none;}' +
      '.ub-input:focus{border-color:#111;}' +
      '.ub-icon-btn{width:34px;height:36px;border:1px solid #e7e3db;background:#faf9f6;border-radius:7px;cursor:pointer;font-size:14px;}' +
      '.ub-send{height:36px;padding:0 14px;border:none;border-radius:7px;background:' +
      accent +
      ';color:#fff;font-size:13px;font-weight:500;cursor:pointer;}' +
      '.ub-send:disabled{opacity:.5;cursor:not-allowed;}' +
      '</style>' +
      (state.open
        ? '<div class="ub-panel">' +
          '<div class="ub-hd"><div><div class="ub-hd-title">' +
          esc(state.config.displayName) +
          '</div><div class="ub-hd-sub">' +
          (state.config.isWithinBusinessHours ? '在线 · 通常几分钟内回复' : '非工作时间 · 请留言或留下邮箱') +
          '</div></div><button class="ub-close" id="ub-close" type="button">×</button></div>' +
          '<div class="ub-prechat">' +
          '<input id="ub-vname" placeholder="您的称呼" value="' +
          esc(visitorName) +
          '"/>' +
          '<input id="ub-vemail" type="email" placeholder="联系邮箱（选填）" value="' +
          esc(visitorEmail) +
          '"/>' +
          '</div>' +
          '<div class="ub-body" id="ub-body">' +
          msgsHtml +
          '</div>' +
          '<div class="ub-ft">' +
          (attChips ? '<div class="ub-chips">' + attChips + '</div>' : '') +
          '<form class="ub-form" id="ub-form">' +
          '<input type="file" id="ub-file" style="display:none"/>' +
          '<button type="button" class="ub-icon-btn" id="ub-upload-btn" title="上传图片或文件">' +
          (state.uploading ? '…' : '📎') +
          '</button>' +
          '<input class="ub-input" id="ub-text" placeholder="输入消息..." autocomplete="off"/>' +
          '<button class="ub-send" type="submit"' +
          (state.sending ? ' disabled' : '') +
          '>发送</button>' +
          '</form>' +
          '</div>' +
          '</div>'
        : '') +
      '<button class="ub-btn" id="ub-toggle" type="button" aria-label="打开在线客服">' +
      (state.open ? '✕' : '💬') +
      '</button>';

    var toggle = shadow.getElementById('ub-toggle');
    if (toggle) {
      toggle.onclick = function () {
        state.open = !state.open;
        render();
        if (state.open) fetchMessages();
      };
    }

    var closeBtn = shadow.getElementById('ub-close');
    if (closeBtn) {
      closeBtn.onclick = function () {
        state.open = false;
        render();
      };
    }

    var nameInput = shadow.getElementById('ub-vname');
    var emailInput = shadow.getElementById('ub-vemail');
    if (nameInput) {
      nameInput.onchange = function () {
        visitorName = nameInput.value.trim();
        lsSet(storageKey + '_name', visitorName);
      };
    }
    if (emailInput) {
      emailInput.onchange = function () {
        visitorEmail = emailInput.value.trim();
        lsSet(storageKey + '_email', visitorEmail);
      };
    }

    shadow.querySelectorAll('[data-rm-att]').forEach(function (btn) {
      btn.onclick = function () {
        var idx = Number(btn.getAttribute('data-rm-att'));
        state.pendingAttachments.splice(idx, 1);
        render();
      };
    });

    var uploadBtn = shadow.getElementById('ub-upload-btn');
    var fileInput = shadow.getElementById('ub-file');
    if (uploadBtn && fileInput) {
      uploadBtn.onclick = function () {
        fileInput.click();
      };
      fileInput.onchange = function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        state.uploading = true;
        render();
        var fd = new FormData();
        fd.append('file', f);
        fetch(apiBase + '/api/widget/' + encodeURIComponent(accountId) + '/uploads', {
          method: 'POST',
          body: fd
        })
          .then(function (r) {
            return r.json();
          })
          .then(function (d) {
            if (d && d.attachment) state.pendingAttachments.push(d.attachment);
          })
          .finally(function () {
            state.uploading = false;
            render();
          });
      };
    }

    var form = shadow.getElementById('ub-form');
    if (form) {
      form.onsubmit = function (e) {
        e.preventDefault();
        var textEl = shadow.getElementById('ub-text');
        var text = textEl ? textEl.value.trim() : '';
        if (!text && state.pendingAttachments.length === 0) return;
        if (nameInput) {
          visitorName = nameInput.value.trim();
          lsSet(storageKey + '_name', visitorName);
        }
        if (emailInput) {
          visitorEmail = emailInput.value.trim();
          lsSet(storageKey + '_email', visitorEmail);
        }
        state.sending = true;
        var atts = state.pendingAttachments.slice();
        state.pendingAttachments = [];
        render();

        fetch(apiBase + '/api/widget/' + encodeURIComponent(accountId) + '/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            visitorId: visitorId,
            visitorName: visitorName || '官网访客',
            visitorEmail: visitorEmail || '',
            bodyText: text,
            attachments: atts
          })
        })
          .then(function () {
            return fetchMessages();
          })
          .finally(function () {
            state.sending = false;
            render();
          });
      };
    }

    var bodyEl = shadow.getElementById('ub-body');
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function fetchConfig() {
    fetch(apiBase + '/api/widget/' + encodeURIComponent(accountId) + '/config')
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (d) {
        if (d) {
          state.config = Object.assign({}, state.config, d);
          render();
        }
      })
      .catch(function () {});
  }

  function fetchMessages() {
    return fetch(
      apiBase +
        '/api/widget/' +
        encodeURIComponent(accountId) +
        '/messages?visitorId=' +
        encodeURIComponent(visitorId)
    )
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (d) {
        if (d && Array.isArray(d.messages)) {
          state.messages = d.messages;
          render();
        }
      })
      .catch(function () {});
  }

  fetchConfig();
  render();
  setInterval(function () {
    if (state.open) fetchMessages();
  }, 3000);
})();
