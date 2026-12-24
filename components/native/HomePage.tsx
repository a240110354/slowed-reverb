// Home: the deck is the first screen; the sections below answer the visitor's
// questions in the order the approved copy asks them. Every section renders
// from content.home.sections in its array order (the Studio reorders them
// without code changes).
import { Closing, Container, Faq, HeroTool, Points, Section, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";
import { SlowedReverbDeck } from "./SlowedReverbDeck";

type CopyItem = { title?: string; body?: string };
type CopySetting = { name?: string; value?: string };
type CopySection = {
  id?: string;
  title?: string;
  body?: string;
  items?: CopyItem[];
  steps?: CopyItem[];
  settings?: CopySetting[];
  faq?: { question: string; answer: string }[];
  cta?: string;
};

// The three named edits and the real numbers behind them; the deck reproduces
// each one from its two sliders and the pitch select.
const PRESET_VALUES: Array<{ speed: string; pitch: string; reverb: string }> = [
  { speed: "0.85×", pitch: "Follows the tape", reverb: "30%" },
  { speed: "0.90×", pitch: "Original kept", reverb: "10%" },
  { speed: "0.80×", pitch: "Follows the tape", reverb: "45%" },
];

function PresetTable({ items }: { items: CopyItem[] }) {
  const rows: Array<{ label: string; cells: string[] }> = [
    { label: "Speed", cells: PRESET_VALUES.map((p) => p.speed) },
    { label: "Pitch", cells: PRESET_VALUES.map((p) => p.pitch) },
    { label: "Reverb", cells: PRESET_VALUES.map((p) => p.reverb) },
    { label: "Best for", cells: items.map((item) => item.body ?? "") },
  ];
  return (
    <div className="ss-scroll">
      <table className="sr-presets">
        <thead>
          <tr>
            <th scope="col">Setting</th>
            {items.map((item, index) => (
              <th scope="col" key={item.title ?? index}>{item.title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {row.cells.map((cell, index) => (
                <td key={index} className={row.label === "Speed" || row.label === "Reverb" ? "sr-num" : undefined}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SettingsTable({ settings }: { settings: CopySetting[] }) {
  return (
    <div className="ss-scroll">
      <table className="sr-presets">
        <tbody>
          {settings.map((setting, index) => (
            <tr key={setting.name ?? index}>
              <th scope="row">{setting.name}</th>
              <td className={setting.name === "Speed" || setting.name === "Room reverb" ? "sr-num" : undefined}>{setting.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function HomePage({ content, config, route }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const sections = (content.sections ?? []) as CopySection[];
  const faq = content.faq ?? [];
  const ctas = content.ctas ?? [];
  const closing = sections.find((section) => section.id === "start-your-edit");
  const bodySections = sections.filter((section) => section.id !== "start-your-edit");

  const renderSection = (section: CopySection, index: number) => {
    const key = section.id ?? `section-${index}`;
    switch (section.id) {
      case "how-it-works":
        return (
          <Section key={key} id={key} title={section.title} lead={section.body}>
            <Points ordered items={(section.steps ?? []).map((step) => ({ title: step.title, text: step.body }))} />
          </Section>
        );
      case "slowed-reverb-generator":
        // Prose section: the copy's own paragraphs (its markdown links live
        // through the kit's paragraph renderer), no Points grid.
        return (
          <Section key={key} id={key} title={section.title}>
            {section.body}
            <p className="ss-small">
              Want the full walkthrough? Follow{" "}
              <a href="/how-to-make-slowed-reverb/">How to make slowed + reverb</a> — every step with the exact settings.
            </p>
          </Section>
        );
      case "presets":
        return (
          <Section key={key} id={key} title={section.title} lead={section.body}>
            <PresetTable items={section.items ?? []} />
          </Section>
        );
      case "tiktok-settings":
        return (
          <Section key={key} id={key} title={section.title} lead={section.body} aside={<SettingsTable settings={section.settings ?? []} />} />
        );
      case "tiktok-faq":
        return (
          <Section key={key} id={key} title={section.title}>
            <Faq items={(section.faq ?? []).map((entry) => ({ question: entry.question, answer: entry.answer }))} />
          </Section>
        );
      default:
        return (
          <Section key={key} id={key} title={section.title} lead={section.body}>
            {section.items?.length ? (
              <Points items={section.items.map((item) => ({ title: item.title, text: item.body }))} />
            ) : null}
          </Section>
        );
    }
  };

  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <HeroTool
          id="tool"
          title={content.h1}
          intro={
            <>
              <p>{inline(content.heroText)}</p>
              {ctas.length ? (
                <p className="ss-cluster sr-hero-ctas">
                  {ctas.map((cta, index) => (
                    <a key={cta.href ?? index} href={cta.href} className={cta.primary ? "ss-primary" : "sr-quiet-link"}>
                      {cta.label}
                    </a>
                  ))}
                </p>
              ) : null}
            </>
          }
        >
          <SlowedReverbDeck strings={t} />
        </HeroTool>

        {bodySections.map(renderSection)}

        {faq.length ? (
          <Section id="faq" title={t.faqHeading}>
            <Faq items={faq.map((entry) => ({ question: entry.question, answer: entry.answer }))} />
          </Section>
        ) : null}

        {closing ? (
          <Closing
            id={closing.id ?? "start-your-edit"}
            title={closing.title}
            line={closing.body}
            action={
              <a className="ss-primary" href="#tool">
                {closing.cta ?? ctas[0]?.label ?? "Slow a song now"}
              </a>
            }
          />
        ) : null}

        {route.lastModified ? (
          <Container className="ss-small">
            <p className="ss-small">
              Last updated{" "}
              <time dateTime={route.lastModified}>
                {new Date(`${route.lastModified}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
              </time>
            </p>
          </Container>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
