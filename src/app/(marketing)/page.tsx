import { Hero } from "@/components/marketing/sections/hero";
import { ProblemSection } from "@/components/marketing/sections/problem";
import { UnifiedSection } from "@/components/marketing/sections/unified";
import { CapabilitiesSection } from "@/components/marketing/sections/capabilities";
import { InboxShowcase } from "@/components/marketing/sections/showcase-inbox";
import { VideoShowcase } from "@/components/marketing/sections/showcase-video";
import { MemoryShowcase } from "@/components/marketing/sections/showcase-ai";
import { ContinuitySection } from "@/components/marketing/sections/continuity";
import { IntegrationsSection } from "@/components/marketing/sections/integrations";
import { SecuritySection } from "@/components/marketing/sections/security";
import { HowItWorksSection } from "@/components/marketing/sections/how-it-works";
import { PricingSection } from "@/components/marketing/sections/pricing";
import { FaqSection } from "@/components/marketing/sections/faq";

export default function LandingPage() {
  return (
    <>
      <Hero />
      <ProblemSection />
      <UnifiedSection />
      <CapabilitiesSection />
      <InboxShowcase />
      <VideoShowcase />
      <MemoryShowcase />
      <ContinuitySection />
      <IntegrationsSection />
      <SecuritySection />
      <HowItWorksSection />
      <PricingSection />
      <FaqSection />
    </>
  );
}
