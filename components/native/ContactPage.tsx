// The contact page: the message form is the protagonist, sitting where the
// eye lands with its status line; the reading column beside it says what to
// write about and what the site cannot help with, in the approved order.
import { Container, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { ContactForm } from "@/components/site/ContactForm";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function ContactPage({ content, config, route }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <div className="ss-doc-opening" data-copy="opening">
          <Container>
            <h1 className="ss-doc-title">{content.h1}</h1>
            <p className="ss-doc-lead">{inline(content.heroText)}</p>
          </Container>
        </div>
        <div className="ss-contact" data-copy="row">
          <Container>
            <div className="ss-contact-grid">
              <ContactForm strings={t} />
              <div className="ss-contact-guide">
                {(content.sections ?? []).map((section, index) => (
                  <section key={section.id ?? `contact-section-${index}`} id={section.id} className="ss-contact-block">
                    <h2>{section.title}</h2>
                    {section.body ? <p>{inline(section.body)}</p> : null}
                    {section.items?.length ? (
                      <ul>
                        {section.items.map((item, itemIndex) => (
                          <li key={`contact-item-${itemIndex}`}>
                            {item.title ? <strong>{item.title}{item.body ? ": " : null}</strong> : null}
                            {item.body ? <span>{inline(item.body)}</span> : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </section>
                ))}
              </div>
            </div>
          </Container>
        </div>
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
