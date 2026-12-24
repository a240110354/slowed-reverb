// The about page: the same document shape as /cookies/ — the opening (h1,
// lead, the approved calls to action), then the approved sections in order
// and the FAQ, drawn by the shared DocBody. Content is content/about.json.
import { Container, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { DocBody } from "@/components/site/DocBody";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function AboutPage({ content, config, route }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <div className="ss-doc-opening" data-copy="opening">
          <Container>
            <h1 className="ss-doc-title">{content.h1}</h1>
            <p className="ss-doc-lead">{inline(content.heroText)}</p>
            <div className="ss-doc-ctas">
              {(content.ctas ?? []).map((cta) => (
                <a key={cta.href} href={cta.href} className={cta.primary ? "ss-primary" : "ss-doc-quiet"}>
                  {cta.label}
                </a>
              ))}
            </div>
          </Container>
        </div>
        <DocBody sections={content.sections ?? []} faq={content.faq ?? []} strings={t} />
        <Container>
          <p className="ss-small">
            Read next: <a href="/how-to-make-slowed-reverb/">how to make slowed + reverb</a>, the step-by-step guide — or{" "}
            <a href="/">open the maker</a>.
          </p>
        </Container>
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
