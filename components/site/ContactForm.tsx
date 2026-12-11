// The contact page's message form: the page's one interactive object. It
// posts to the site's own Worker (POST /api/_site/contact, which keeps the
// message in the site's D1 table) and reports the outcome in the status line
// under the button — stored, or why not. Every word comes from
// uiStringsFor(language), passed in as props by the page; a client component
// never imports lib/site-config.
"use client";

import { useState, type FormEvent } from "react";
import type { UiStrings } from "@/lib/ui-strings";

type Status = "idle" | "sending" | "sent" | "invalid" | "rate" | "network";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function ContactForm({ strings }: { strings: UiStrings }) {
  const [status, setStatus] = useState<Status>("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const message = String(data.get("message") ?? "").trim();
    if (!name || name.length > 200 || !EMAIL_RE.test(email) || email.length > 320 || !message || message.length > 5000) {
      setStatus("invalid");
      return;
    }
    setStatus("sending");
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email, message }),
      });
      if (response.ok) {
        setStatus("sent");
        form.reset();
      } else {
        setStatus(response.status === 429 ? "rate" : "network");
      }
    } catch {
      setStatus("network");
    }
  }

  const statusText =
    status === "sending"
      ? strings.contactSending
      : status === "sent"
        ? strings.contactSent
        : status === "invalid"
          ? strings.contactErrorFields
          : status === "rate"
            ? strings.contactErrorRate
            : status === "network"
              ? strings.contactErrorNetwork
              : "";

  return (
    <form className="ss-form" data-shipsite-contact onSubmit={submit} noValidate aria-label={strings.contactFormLabel}>
      <h2 className="ss-form-title">{strings.contactFormLabel}</h2>
      <div className="ss-field">
        <label htmlFor="contact-name">{strings.contactNameLabel}</label>
        <input
          id="contact-name"
          name="name"
          type="text"
          autoComplete="name"
          maxLength={200}
          placeholder={strings.contactNamePlaceholder}
        />
      </div>
      <div className="ss-field">
        <label htmlFor="contact-email">{strings.contactEmailLabel}</label>
        <input
          id="contact-email"
          name="email"
          type="email"
          autoComplete="email"
          maxLength={320}
          placeholder={strings.contactEmailPlaceholder}
          aria-describedby="contact-email-hint"
        />
        <p id="contact-email-hint" className="ss-small ss-field-hint">
          {strings.contactEmailHint}
        </p>
      </div>
      <div className="ss-field">
        <label htmlFor="contact-message">{strings.contactMessageLabel}</label>
        <textarea
          id="contact-message"
          name="message"
          rows={7}
          maxLength={5000}
          placeholder={strings.contactMessagePlaceholder}
        />
      </div>
      <button type="submit" className="ss-primary ss-form-send" aria-busy={status === "sending"} disabled={status === "sending"}>
        {status === "sending" ? strings.contactSending : strings.contactSend}
      </button>
      <p className="ss-form-status" data-shipsite-status role="status" aria-live="polite" data-state={status}>
        {statusText}
      </p>
    </form>
  );
}
