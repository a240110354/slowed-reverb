// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Chrome
  navContact: "Contact",
  menu: "Menu",
  footerCopyright: "© {year} Slowed Reverb",

  // The deck (tool surface)
  deckName: "Slowed and reverb deck",
  dropTitle: "Drop a song on the deck",
  dropHint: "Free, no sign-up — MP3, WAV, FLAC, OGG or AAC opens in this tab and never uploads",
  chooseFile: "Choose a file",
  speedLabel: "Speed",
  pitchLabel: "Pitch",
  pitchLinked: "Pitch follows the tape down",
  pitchPreserved: "Keep the original pitch",
  reverbLabel: "Reverb",
  fineTuneLabel: "Fine-tune pitch",
  changeFile: "Change file",
  applyAgain: "Apply again",
  staleHint: "Speed, pitch, reverb or format changed since this render — apply again to hear and download the current settings.",
  formatLabel: "Export format",
  moreOptions: "More options",
  mp3Note: "MP3 export loads a small encoder (about 0.5 MB) from this site, once, the first time you export.",
  applyReady: "Apply slowdown + reverb",
  applyWaiting: "Choose a song first",
  working: "Working…",
  cancel: "Cancel",

  // Working states
  stageDecode: "Opening the file…",
  stageStretch: "Stretching the tape…",
  stageReverb: "Placing the room…",
  stageEncode: "Writing the file…",

  // Result
  stretchLabel: "Stretched to {speed}",
  resultMeta: "{duration} at {speed} · reverb {reverb} · {size}",
  originalLabel: "Original",
  playOriginal: "Play original",
  pauseOriginal: "Pause original",
  play: "Play the edit",
  pause: "Pause the edit",
  seekLabel: "Seek in the edit",
  downloadWav: "Download WAV",
  downloadMp3: "Download MP3",
  reset: "Choose another song",

  // Presets (free keeps 3, Pro keeps 30)
  presetsHeading: "Your presets",
  presetsHint: "Save the speed, pitch and reverb you have set as a named preset, and load it back any time.",
  presetNamePlaceholder: "Name this preset (e.g. Night drive)",
  presetSave: "Save preset",
  presetLoadAria: "Load preset {name}",
  presetDeleteAria: "Delete preset {name}",
  presetCount: "{used} of {max} preset slots used",
  presetEmpty: "No presets saved yet. Set speed, pitch and reverb above, then save the combination here.",
  presetLimitTitle: "You've filled all {free} free preset slots",
  planFreeLabel: "Free",
  planProLabel: "Pro",
  presetUnit: "presets",
  presetWorkaround: "Delete a preset to make room — the tool itself stays free and unlimited.",
  payNotReady: "Upgrades are being set up right now, so Pro is briefly unavailable. The free tool keeps working.",
  proUnlocked: "Pro is active — batch export and 30 preset slots are unlocked.",

  // Batch export (Pro)
  batchHeading: "Batch export",
  batchHint: "Add several songs and export each one with the current speed, pitch and reverb. Part of Pro.",
  batchChoose: "Choose songs to export",
  batchProgress: "Exporting {done} of {total}…",
  batchDone: "Done — {total} files exported. Check your downloads.",
  batchError: "{name} didn't export. The other files carry on.",
  upgradeButton: "Get Pro — $4.99 once",
  upgradeTerms: "One-time payment · batch export + 30 presets · instant unlock",
  upgradeTitle: "Batch export is part of Pro",
  upgradeBullets: "Export many songs with one setting · Save up to 30 named presets · Everything still runs in your browser",

  // Contact form (components/site/ContactForm.tsx)

  // Errors (rendered next to the control that caused them)
  errorDecodeTitle: "That file didn't open as audio",
  errorDecodeBody: "Try a music file in MP3, WAV, FLAC, OGG or AAC. A file that plays in a music player should load here.",
  errorEmptyTitle: "This file holds no audio",
  errorEmptyBody: "The file opened, but it contains no playable sound, so there is nothing to slow. Try a real music file.",
  errorTooLargeTitle: "That file is too big for this device",
  errorTooLargeBody: "Edits run in your browser, and files over about 300 MB don't leave it enough memory. Trim the file and try again.",
  errorRenderTitle: "The edit didn't finish",
  errorRenderBody: "The engine stopped part way through. Trying once more usually gets there; if it keeps stopping, a shorter file or another browser will.",
  retry: "Try again",

  // Contact form (components/site/ContactForm.tsx)
  contactFormLabel: "Send a message to the owner",
  contactNameLabel: "Your name",
  contactNamePlaceholder: "Alex",
  contactEmailLabel: "Your email",
  contactEmailPlaceholder: "you@example.com",
  contactEmailHint: "Only used to reply to you.",
  contactMessageLabel: "Your message",
  contactMessagePlaceholder: "What you were making, what happened, and what you expected…",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactSent: "Message stored — the owner replies by email, usually within a few days.",
  contactErrorFields: "Add your name, a working email and a message, then send once more.",
  contactErrorNetwork: "The message didn't reach the server. Check your connection and send it once more.",
  contactErrorRate: "That's several messages in one hour — try again a little later.",

  faqHeading: "Questions people ask",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
