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
};

// The three named edits and the real numbers behind them; the deck reproduces
// each one from its two sliders and the pitch select.
const PRESET_VALUES: Array<{ speed: string; pitch: string; reverb: string }> = [
  { speed: "0.85×", pitch: "Follows the tape", reverb: "30%" },
  { speed: "0.90×", pitch: "Original kept", reverb: "10%" },
  { speed: "0.80×", pitch: "Follows the tape", reverb: "45%" },
];

/** The visitor's real moment, drawn: the same phrase before and after the stretch. */
function StretchFigure() {
  const bars = 36;
  const amps = Array.from({ length: bars }, (_, i) => {
    const beat = Math.abs(Math.sin((i * Math.PI) / 4));
    const phrase = i < bars * 0.4 ? 0.5 : i < bars * 0.75 ? 0.9 : 0.65;
    return Math.max(0.14, Math.min(1, beat * phrase + 0.18 * Math.sin(i * 1.7)));
  });
  const row = (offset: number, y: number, height: number, gap: number, width: number, fill: string) =>
    amps.map((a, i) => {
      const h = Math.max(2, a * height);
      return <rect key={`${offset}-${i}`} x={offset + i * gap} y={y + (height - h)} width={width} height={h} rx={1} fill={fill} />;
    });
  return (
    <figure className="sr-figure">
      <svg viewBox="0 0 320 122" role="img" aria-label="Two rows of waveform bars: the original phrase compact, the slowed edit spread wider">
        <text x="4" y="12" className="sr-figure-label">Original — 3.4 s</text>
        {row(4, 18, 30, 4.3, 2.4, "var(--quiet)")}
        <text x="4" y="72" className="sr-figure-label">Slowed to 0.85× — 4.0 s</text>
        {row(4, 78, 30, 8.8, 2.4, "var(--accent)")}
      </svg>
      <figcaption className="ss-small">
        A 3.4-second phrase slowed to 0.85× lasts 4.0 seconds: the same sound spread over more time, which is the whole edit.
      </figcaption>
    </figure>
  );
}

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

  const renderSection = (section: CopySection, index: number) => {
    const key = section.id ?? `section-${index}`;
    switch (section.id) {
      case "how-it-works":
        return (
          <Section key={key} id={key} title={section.title} lead={section.body}>
            <Points ordered items={(section.steps ?? []).map((step) => ({ title: step.title, text: step.body }))} />
          </Section>
        );
      case "what-is-slowed-reverb":
        return (
          <Section key={key} id={key} title={section.title} lead={section.body} aside={<StretchFigure />}>
            <ol className="ss-points" data-columns="1">
              {(section.items ?? []).map((item, itemIndex) => (
                <li key={item.title ?? itemIndex}>
                  <div className="ss-point">
                    {item.title ? <strong className="ss-point-title">{item.title}</strong> : null}
                    {item.body ? <span>{inline(item.body)}</span> : null}
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        );
      case "local-processing":
        return (
          <Section key={key} id={key} title={section.title} lead={section.body} band>
            <ul className="ss-points" data-columns="1">
              {(section.items ?? []).map((item, itemIndex) => (
                <li key={item.title ?? itemIndex}>
                  <div className="ss-point">
                    {item.title ? <strong className="ss-point-title">{item.title}</strong> : null}
                    {item.body ? <span>{inline(item.body)}</span> : null}
                  </div>
                </li>
              ))}
            </ul>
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
          <Section key={key} id={key} title={section.title} lead={section.body} aside={<SettingsTable settings={section.settings ?? []} />}>
            <p>
              These are the deck's own <strong>Late-night lo-fi</strong> preset. Set them on the controls at the top of this
              page, play your song through, and export when it sounds right.
            </p>
          </Section>
        );
      case "start-your-edit":
        return (
          <Closing
            key={key}
            id={key}
            title={section.title}
            line={section.body}
            action={
              <a className="ss-primary" href="#slowed-reverb">
                {ctas[0]?.label ?? "Slow a song now"}
              </a>
            }
          />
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

        {sections.map(renderSection)}

        {faq.length ? (
          <Section id="faq" title={t.faqHeading}>
            <Faq items={faq.map((entry) => ({ question: entry.question, answer: entry.answer }))} />
          </Section>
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
