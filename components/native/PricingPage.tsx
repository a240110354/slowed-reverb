// The pricing page: the same document shape as /about/ — opening (h1, lead),
// then the two plans side by side in the layout kit's Plans/PlanCard, the
// plan FAQ, and a read-next line back to the tool and the guide. Content is
// content/pricing.json.
import { Container, Faq, Plans, PlanCard, Section, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { DocBody } from "@/components/site/DocBody";
import { uiStringsFor } from "@/lib/ui-strings";
import BuyButton from "./BuyButton";
import type { NativeRouteProps } from "./registry";

export default function PricingPage({ content, config, route }: NativeRouteProps) {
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
        <Section id="plans" title="What each plan includes">
          <Plans>
            <PlanCard
              name={content.free.name}
              price={content.free.price}
              period={content.free.period}
              terms={content.free.terms}
              features={content.free.features}
              action={
                <a className="ss-primary" href="/">
                  Open the maker
                </a>
              }
            />
            <PlanCard
              name={content.pro.name}
              price={content.pro.price}
              period={content.pro.period}
              terms={content.pro.terms}
              features={content.pro.features}
              featured
              action={<BuyButton tier="pro" period="month" label="Start Pro checkout" />}
            />
          </Plans>
        </Section>
        <Section id="plan-questions" title="Questions about the plans">
          <Faq items={content.faq ?? []} />
        </Section>
        <Container>
          <p className="ss-small">
            Read next: <a href="/how-to-make-slowed-reverb/">how to make slowed + reverb</a> — or{" "}
            <a href="/">open the maker</a> and try it free.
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
