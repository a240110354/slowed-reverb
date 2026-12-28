// The pricing page: the two plans are the protagonist up front — Free keeps
// the whole core tool (single-song live preview, WAV export, 3 presets), Pro
// is one $4.99 payment for batch export and 30 saved presets. The Pro
// checkout control renders only once /api/pay/status confirms this
// environment can actually take a payment, so a visitor never sees a buy
// button the site cannot honour.
import { Container, Faq, inline, Plans, PlanCard } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import type { NativeRouteProps } from "./registry";
import { FreePlanAction, ProPlanAction, PurchaseStatus } from "./pricing-actions";

export default function PricingPage({ content, config, route }: NativeRouteProps) {
  const freeFeatures = [
    "Single-song live preview: drag the speed and reverb sliders and hear the result change as you drag",
    "WAV export of the full slowed + reverb render, no watermark",
    "3 saved custom presets, kept in your browser",
    "Runs entirely on your device — no upload, no account needed",
  ];
  const proFeatures = [
    "Everything in Free",
    "Batch export: queue a folder of songs and render them all with one settings run",
    "Up to 30 saved custom presets, kept on your account",
    "Presets follow your Google sign-in to any browser",
    "One payment — no subscription, no renewal",
  ];
  return (
    <>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main">
        <div className="ss-doc-opening" data-copy="opening">
          <Container>
            <h1 className="ss-doc-title">{content.h1}</h1>
            <p className="ss-doc-lead">{inline(content.heroText)}</p>
            <PurchaseStatus />
          </Container>
        </div>
        <Container>
          <Plans>
            <PlanCard
              name="Free"
              price="$0"
              period="for good"
              terms="The full core tool, no account needed."
              features={freeFeatures}
              action={<FreePlanAction href="/" label="Open the tool" />}
            />
            <PlanCard
              name="Pro"
              className="sr-pro-plan"
              price="$4.99"
              period="one payment"
              terms="One payment, yours for good. Buying starts with a Google sign-in so your Pro features follow you."
              features={proFeatures}
              featured
              action={
                <ProPlanAction
                  offer={{
                    href: "/api/pay/checkout?plan=pro",
                    label: "Get Pro — $4.99, one payment",
                    terms: "Paid securely on the payment provider's own hosted page. The site never sees your card details.",
                  }}
                />
              }
            />
          </Plans>
        </Container>
        {(content.sections ?? []).map((section, index) => (
          <section key={section.id ?? `pricing-section-${index}`} id={section.id} className="ss-section" data-reading="">
            <Container>
              <h2>{section.title}</h2>
              {section.body ? <p>{inline(section.body)}</p> : null}
              {section.items?.length ? (
                <ul>
                  {section.items.map((item, itemIndex) => (
                    <li key={`pricing-item-${itemIndex}`}>
                      {item.title ? <strong>{item.title}{item.body ? ": " : null}</strong> : null}
                      {item.body ? <span>{inline(item.body)}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Container>
          </section>
        ))}
        {content.faq?.length ? (
          <section className="ss-section" data-reading="" aria-labelledby="pricing-faq">
            <Container>
              <h2 id="pricing-faq">Pricing questions</h2>
              <Faq items={content.faq.map((item, index) => ({ key: `pricing-faq-${index}`, question: item.question, answer: item.answer }))} />
            </Container>
          </section>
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
