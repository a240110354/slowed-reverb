import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import ContactPage from "./ContactPage";
import AboutPage from "./AboutPage";
import CookiesPage from "./CookiesPage";
import PrivacyPage from "./PrivacyPage";
import TermsPage from "./TermsPage";
import HowToMakeSlowedReverbPage from "./HowToMakeSlowedReverbPage";
import SlowedReverbSettingsForVocalsPage from "./SlowedReverbSettingsForVocalsPage";
import PricingPage from "./PricingPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/contact/": ContactPage,
  "/about/": AboutPage,
  "/how-to-make-slowed-reverb/": HowToMakeSlowedReverbPage,
  "/slowed-reverb-settings-for-vocals/": SlowedReverbSettingsForVocalsPage,
  "/pricing/": PricingPage,
  "/cookies/": CookiesPage,
  "/privacy/": PrivacyPage,
  "/terms/": TermsPage,
};

