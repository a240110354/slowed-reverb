// The privacy policy: what the site keeps, in the order a reader asks. The
// opening carries the h1, the policy's one-line summary and the two paths out
// (the tool, contact); the body renders the approved sections in their array
// order and closes with the FAQ.
import { Container, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { DocBody } from "@/components/site/DocBody";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function PrivacyPage({ content, config, route }: NativeRouteProps) {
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
      </main>
      <SiteFooter config={config} />
    </>
  );
}
