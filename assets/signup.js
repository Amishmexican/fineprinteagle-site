/* Fine Print Eagle: send the checklist signup to Kit in the background and show the result in the card.
   Without JavaScript (or fetch) the form still posts to Kit the normal way.
   track.js logs each attempt on submit; this file adds one "signup_success" event when Kit accepts it. */
(function () {
  "use strict";
  var form = document.getElementById("signup");

  // track.js has already read ?src= (e.g. from /checklist) and kept it for this visit; tidy the address bar.
  try {
    var u = new URL(location.href);
    if (u.searchParams.has("src")) {
      u.searchParams.delete("src");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    }
  } catch (e) {}

  if (!form || !window.fetch || !window.FormData) return;
  var ask = form.querySelector(".card-ask");
  var input = form.querySelector('input[name="email_address"]');
  var button = form.querySelector('button[type="submit"]');
  var errorBox = document.getElementById("signup-error");
  var done = document.getElementById("signup-done");
  if (!ask || !input || !button || !errorBox || !done) return;
  var buttonText = button.textContent;
  var busy = false;

  function setBusy(on) {
    busy = on;
    button.disabled = on;
    button.textContent = on ? "Sending…" : buttonText;
    input.readOnly = on;
    if (on) form.setAttribute("aria-busy", "true"); else form.removeAttribute("aria-busy");
  }

  function showError(badAddress) {
    errorBox.textContent = "";
    if (badAddress) {
      errorBox.textContent = "That email address doesn’t look right. Check for a typo or try another one.";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    var mail = document.createElement("a");
    mail.href = "mailto:eagle@fineprinteagle.com";
    mail.textContent = "eagle@fineprinteagle.com";
    errorBox.appendChild(document.createTextNode("Couldn’t send that. Check your connection and try again, or email "));
    errorBox.appendChild(mail);
    errorBox.appendChild(document.createTextNode("."));
  }

  function showSuccess(address) {
    var h = document.createElement("h2");
    h.id = "signup-done-title";
    h.tabIndex = -1;
    h.textContent = "Check your inbox.";
    var p = document.createElement("p");
    // The address as text nodes, with a line-break chance before "@" and each "." for long addresses.
    var who = document.createElement("strong");
    address.split(/(?=[@.])/).forEach(function (part, i) {
      if (i) who.appendChild(document.createElement("wbr"));
      who.appendChild(document.createTextNode(part));
    });
    p.appendChild(document.createTextNode("The checklist is on its way to "));
    p.appendChild(who);
    p.appendChild(document.createTextNode(". Look for “Your Fine Print Checklist” from Fine Print Eagle and tap “Get the checklist” to confirm and download. Not there in two minutes? Look in Spam or Promotions."));
    var again = document.createElement("button");
    again.type = "button";
    again.className = "card-again";
    again.textContent = "Wrong address? Enter it again.";
    again.addEventListener("click", showForm);
    ask.hidden = true;
    done.appendChild(h);
    done.appendChild(p);
    done.appendChild(again);
    form.setAttribute("aria-labelledby", h.id);
    try { h.focus({ preventScroll: true }); } catch (e) { h.focus(); }
    var r = form.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight * 0.6) form.scrollIntoView({ block: "start", behavior: "smooth" });
    if (window.fpeTrack) window.fpeTrack.event("click", "signup_success");
  }

  // "Wrong address?": back to the form, typed address kept, cursor in the field.
  function showForm() {
    done.textContent = "";
    ask.hidden = false;
    form.setAttribute("aria-labelledby", "signup-title");
    input.focus();
  }

  // Links to #signup (header, lower buttons, footer, skip link) go straight to the email field.
  // scrollIntoView honours the card's scroll-margin-top, so the eagle's head stays in view on phones.
  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var link = e.target && e.target.closest ? e.target.closest('a[href="#signup"]') : null;
    if (!link || ask.hidden) return;
    e.preventDefault();
    try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); }
    form.scrollIntoView({ block: "start" });
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (busy) return;
    errorBox.textContent = "";
    input.removeAttribute("aria-invalid");
    var address = input.value.trim();
    var body = new FormData(form);
    setBusy(true);
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 20000) : 0;
    fetch(form.action, {
      method: "POST", body: body, headers: { Accept: "application/json" },
      mode: "cors", credentials: "omit", signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (data) { return { ok: res.ok, data: data || {} }; });
      })
      .then(function (r) {
        clearTimeout(timer);
        setBusy(false);
        if (r.ok && r.data.status === "success") return showSuccess(address);
        var fields = (r.data.errors && r.data.errors.fields) || [];
        showError(fields.indexOf("email_address") !== -1);
      })
      .catch(function () {
        clearTimeout(timer);
        setBusy(false);
        showError(false);
      });
  });
})();
