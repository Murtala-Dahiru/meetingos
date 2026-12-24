import type { Metadata } from "next";
import { FaqSection } from "@/components/marketing/sections/faq";
import { FeaturesSection } from "@/components/marketing/sections/features";
import { FinalCtaSection } from "@/components/marketing/sections/final-cta";
import { Hero } from "@/components/marketing/sections/hero";
import { SecuritySection } from "@/components/marketing/sections/security";
import { SolutionsSection } from "@/components/marketing/sections/solutions";
import { StorySection } from "@/components/marketing/sections/story";
import { siteUrl } from "@/lib/site";
import { aiAvailable } from "@/lib/server/ai/gateway";
import { oauthConfigured } from "@/lib/server/inbox/providers/oauth";

export const metadata: Metadata = { alternates: { canonical: "/" } };

/** Only what is true: no ratings, prices or customer numbers. */
const about = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "MeetingOS",
  url: siteUrl("/"),
  applicationCategory: "BusinessApplication",
  operatingSystem: "Any, in a web browser",
  description: "Chat, video meetings, scheduling, people and meeting records in one workspace.",
};

/**
 * The claim, then one meeting followed from preparation to follow-up in the
 * real product, what surrounds it, who else takes part, trust, questions and
 * the decision. Prices are not shown until commercial terms are approved.
 */
export default async function LandingPage() {
  const aiConfigured = await aiAvailable();
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(about) }} />
      <Hero />
      <StorySection />
      <FeaturesSection aiConfigured={aiConfigured} mailConfigured={oauthConfigured("gmail") || oauthConfigured("outlook")} />
      <SolutionsSection />
      <SecuritySection />
      <FaqSection />
      <FinalCtaSection />
    </>
  );
}
