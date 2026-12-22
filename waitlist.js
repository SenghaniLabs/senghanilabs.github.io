// Waitlist sign-up, sent to Formspree.
// Kept in its own file so the page's security policy can block every inline script.
"use strict";

// Do not work inside someone else's page (stops click-tricks through a hidden frame).
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  try { window.top.location = window.self.location.href; } catch { /* a sandboxed frame: stay hidden */ }
}

const FORM_ENDPOINT = "https://formspree.io/f/mbgyjqpg";
const MIN_SECONDS = 3;      // people take longer than this to type an email; bots do not
const MAX_PER_VISIT = 2;    // no reason to sign up more than twice from one page
const openedAt = Date.now();
let sent = 0;

document.querySelectorAll("form[data-waitlist]").forEach(form => {
  const note = form.nextElementSibling;
  const btn = form.querySelector("button");
  const label = btn.textContent;
  const email = form.querySelector('input[type="email"]');
  const trap = form.querySelector('input[name="_gotcha"]');

  const done = () => {
    form.reset();
    note.className = "note ok";
    note.textContent = "You're on the list. We'll write once, when it's ready.";
    btn.disabled = true;
    btn.textContent = "You're in";
  };

  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (btn.disabled) return;

    // Bots fill the hidden field or submit at once: show success, send nothing.
    const tooFast = (Date.now() - openedAt) / 1000 < MIN_SECONDS;
    if ((trap && trap.value) || tooFast || sent >= MAX_PER_VISIT) { done(); return; }

    const address = email.value.trim();
    if (address.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) {
      note.className = "note err";
      note.textContent = "Please check your email address.";
      return;
    }

    btn.disabled = true;
    btn.textContent = "Joining…";
    note.className = "note";
    try {
      const body = new FormData();
      body.append("email", address);
      const res = await fetch(FORM_ENDPOINT, { method: "POST", body, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error();
      sent++;
      done();
    } catch {
      note.className = "note err";
      note.textContent = "Something went wrong. Please try again in a moment.";
      btn.disabled = false;
      btn.textContent = label;
    }
  });
});
