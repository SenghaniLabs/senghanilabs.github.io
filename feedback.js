// Beta feedback, sent to Formspree (the same form as the waitlist, marked "Feedback").
// Kept in its own file so the page's security policy can block every inline script.
"use strict";

// Do not work inside someone else's page (stops click-tricks through a hidden frame).
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  try { window.top.location = window.self.location.href; } catch { /* a sandboxed frame: stay hidden */ }
}

const FEEDBACK_ENDPOINT = "https://formspree.io/f/mbgyjqpg";
const MIN_SECONDS = 5;      // nobody writes real feedback faster than this; bots do
const MAX_PER_VISIT = 5;
const openedAt = Date.now();
let sent = 0;

const form = document.querySelector("form[data-feedback]");
if (form) {
  const note = form.nextElementSibling;
  const btn = form.querySelector('button[type="submit"]');
  const message = form.elements.message;
  const email = form.elements.email;
  const count = form.querySelector(".count");

  message.addEventListener("input", () => { count.textContent = `${message.value.length} / 3000`; });

  const say = (text, kind) => { note.className = "note" + (kind ? " " + kind : ""); note.textContent = text; };

  const thanks = () => {
    form.reset();
    count.textContent = "0 / 3000";
    say("Thank you! Your feedback has been sent to the team.", "ok");
    btn.textContent = "Send more feedback";
    btn.disabled = false;
  };

  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (btn.disabled) return;

    // Bots fill the hidden field or submit at once: thank them, send nothing.
    const tooFast = (Date.now() - openedAt) / 1000 < MIN_SECONDS;
    if (form.elements._gotcha.value || tooFast || sent >= MAX_PER_VISIT) { thanks(); return; }

    const text = message.value.trim();
    if (text.length < 5) { say("Please write a little more so we can help.", "err"); message.focus(); return; }
    const address = email.value.trim();
    if (address && (address.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address))) {
      say("Please check your email address, or leave it blank.", "err"); email.focus(); return;
    }

    const body = new FormData();
    body.append("form", "Feedback");
    body.append("_subject", "Defio feedback: " + form.elements.type.value);
    body.append("type", form.elements.type.value);
    body.append("message", text.slice(0, 3000));
    const version = form.elements.version.value.trim().slice(0, 40);
    const phone = form.elements.phone.value.trim().slice(0, 60);
    if (version) body.append("app_version", version);
    if (phone) body.append("phone", phone);
    if (address) body.append("email", address);   // Formspree sets this as the reply-to address

    btn.disabled = true;
    btn.textContent = "Sending…";
    say("");
    try {
      const res = await fetch(FEEDBACK_ENDPOINT, { method: "POST", body, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error();
      sent++;
      thanks();
    } catch {
      say("Something went wrong. Please try again in a moment, or email senghanilabs@gmail.com.", "err");
      btn.disabled = false;
      btn.textContent = "Send feedback";
    }
  });
}
