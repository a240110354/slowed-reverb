"use client";
// The site's chrome: one header row (brand left, links grouped close, menu at
// the right) and a footer of link columns. Both are the site's own look on the
// platform's layout kit; every page renders them.
import { Brand, Footer, Header } from "@/components/Layout";
import { AccountArea } from "@/components/AccountArea";
import { usePathname } from "next/navigation";
import { formatMessage, uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";

function navLinks(config: SiteConfig, path: string, t: ReturnType<typeof uiStringsFor>) {
  const current = (href: string) => (href === path ? "page" : undefined);
  const fromConfig = (config.nav ?? [])
      // The brand link in the header already leads home; a nav entry with the
      // same label and destination would render a second identical link on the
      // same row (QA rendered-layout), so it stays out of the nav and the menu.
      .filter((item) => item.href !== "/" && item.label !== config.brandName)
      .map((item, index) => (
    <a key={`${item.href}-${index}`} href={item.href} aria-current={current(item.href)}>
      {item.label}
    </a>
  ));
  // Every top-level page the site publishes stays reachable from the chrome.
  const contact = <a href="/contact/" aria-current={current("/contact/")}>{t.navContact}</a>;
  return (
    <>
      {fromConfig}
      {contact}
    </>
  );
}

export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const path = currentPath ?? pathname ?? "/";
  const t = uiStringsFor(config.language);
  return (
    <>
      {/* Skip link: the first Tab stop on every page, ahead of the header's
          links; it jumps past the nav to the page's main landmark (#main). */}
      <a className="ss-skip" href="#main">Skip to main content</a>
      <Header
      brand={
        <Brand
          name={config.brandName}
          logo={config.brandLogo ? <img src={config.brandLogo} alt="" width={30} height={30} /> : undefined}
        />
      }
      links={navLinks(config, path, t)}
      actions={<AccountArea />}
      menuLabel={t.menu}
    />
    </>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  const t = uiStringsFor(config.language);
  return (
    <Footer
      smallprint={
        <>
          <p>{formatMessage(t.footerCopyright, { year: new Date().getFullYear() })}</p>
          <p className="ss-small">{config.footerNote}</p>
        </>
      }
    >
      {(config.footerGroups ?? []).map((group, index) => (
        <nav key={group.title ?? index} className="ss-footer-group" aria-label={typeof group.title === "string" ? group.title : undefined}>
          <h2 className="ss-footer-heading">{group.title}</h2>
          <ul>
            {(group.links ?? []).map((link, linkIndex) => (
              <li key={`${link.href}-${linkIndex}`}>
                <a href={link.href}>{link.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </Footer>
  );
}
