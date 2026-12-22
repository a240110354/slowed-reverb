import { Container, inline, PlanCard, Plans } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import pricing from "@/content/pricing.json";
import type { NativeRouteProps } from "./registry";

export default function PricingPage({ content, config, route }: NativeRouteProps) {
  return <>
    <SiteHeader config={config} currentPath={route.path} />
    <main id="main" className="ss-doc-opening">
      <Container>
        <h1 className="ss-doc-title">{content.h1}</h1>
        <p className="ss-doc-lead">{inline(content.heroText)}</p>
        <h2>Compare plans</h2>
        <Plans periods={{ month: "Monthly", year: "Yearly · save 17%" }}>
          <PlanCard name="Free" price="$0" terms="No account needed." features={pricing.free}>
            <a className="ss-primary" href="/">Open the free editor</a>
          </PlanCard>
          {(["month", "year"] as const).map(period => (
            <PlanCard key={period} name="Pro · Coming soon" featured billing={period}
              price={period === "month" ? "$6" : "$5"} period="/month"
              terms={period === "month" ? pricing.monthly : pricing.annual} features={pricing.pro}>
              <strong>Recommended for creators</strong>
            </PlanCard>
          ))}
        </Plans>
        <p><a href="/refund-policy/">Refunds and cancellation</a></p>
      </Container>
    </main>
    <SiteFooter config={config} />
  </>;
}
